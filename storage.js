const DB_NAME = "my-visual-cards";
const DB_VERSION = 1;
const STORE_NAME = "cards";

let databasePromise;

function openDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("На этом устройстве недоступно локальное хранилище карточек."));
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      databasePromise = undefined;
      reject(request.error || new Error("Не удалось открыть хранилище карточек."));
    };
    request.onblocked = () => {
      databasePromise = undefined;
      reject(new Error("Хранилище занято другой вкладкой. Закройте её и попробуйте ещё раз."));
    };
  });

  return databasePromise;
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("Изменения не удалось сохранить."));
    transaction.onerror = () => reject(transaction.error || new Error("Изменения не удалось сохранить."));
  });
}

function recordFromRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Не удалось прочитать карточки."));
  });
}

function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `card-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function blobToArrayBuffer(blob) {
  if (!blob) return null;
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Не удалось прочитать файл."));
    reader.readAsArrayBuffer(blob);
  });
}

function blobFromBytes(bytes, type) {
  if (!bytes) return null;
  return new Blob([bytes], { type: type || "application/octet-stream" });
}

function cardFromRecord(record) {
  if (!record) return record;
  const { imageBytes, imageType, audioBytes, audioType, ...card } = record;
  return {
    ...card,
    imageBlob: card.imageBlob || blobFromBytes(imageBytes, imageType),
    audioBlob: card.audioBlob || blobFromBytes(audioBytes, audioType),
  };
}

export async function listCards() {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readonly");
  const done = transactionDone(transaction);
  const cards = await recordFromRequest(transaction.objectStore(STORE_NAME).getAll());
  await done;
  return cards.map(cardFromRecord).sort((left, right) => left.createdAt - right.createdAt);
}

export async function saveCard(card) {
  const database = await openDatabase();
  const { imageBlob, audioBlob, ...fields } = card;
  const record = {
    ...fields,
    id: card.id || makeId(),
    updatedAt: Date.now(),
    createdAt: card.createdAt || Date.now(),
    imageBytes: await blobToArrayBuffer(imageBlob),
    imageType: imageBlob?.type || "",
    audioBytes: await blobToArrayBuffer(audioBlob),
    audioType: audioBlob?.type || "",
  };
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const done = transactionDone(transaction);
  transaction.objectStore(STORE_NAME).put(record);
  await done;
  return cardFromRecord(record);
}

export async function deleteCard(id) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const done = transactionDone(transaction);
  transaction.objectStore(STORE_NAME).delete(id);
  await done;
}
