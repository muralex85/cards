import { deleteCard, listCards, saveCard } from "./storage.js?v=2";

const $ = (selector) => document.querySelector(selector);
const cardsGrid = $("#cardsGrid");
const emptyState = $("#emptyState");
const statusMessage = $("#statusMessage");
const manageButton = $("#manageButton");
const manageButtonLabel = $("#manageButtonLabel");
const manageHint = $("#manageHint");
const managerBar = $("#managerBar");
const addCardButton = $("#addCardButton");
const cardDialog = $("#cardDialog");
const cardForm = $("#cardForm");
const dialogTitle = $("#dialogTitle");
const cardLabel = $("#cardLabel");
const cardHidden = $("#cardHidden");
const colorPalette = $("#colorPalette");
const cardImage = $("#cardImage");
const cardAudio = $("#cardAudio");
const imageNote = $("#imageNote");
const audioNote = $("#audioNote");
const audioPreview = $("#audioPreview");
const recordButton = $("#recordButton");
const recordingIndicator = $("#recordingIndicator");
const installButton = $("#installButton");

let cards = [];
let isManaging = false;
let holdTimer;
let editingCard = null;
let selectedAudio = null;
let recordedAudio = null;
let previewUrl = null;
let mediaRecorder = null;
let installPrompt = null;
let activeAudio = null;
let activeAudioUrl = null;
let cardImageUrls = [];
let lastCardActivationAt = 0;
let selectedCardColor = "#ffffff";

function showStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("is-error", isError);
}

function friendlyError(error, fallback) {
  if (error?.name === "QuotaExceededError") {
    return "Не хватило места для сохранения. Освободите место на устройстве и попробуйте ещё раз.";
  }
  if (/Failed to write blobs/i.test(error?.message || "")) {
    return "Браузер не смог сохранить файл. Перезапустите приложение и попробуйте ещё раз. Если ошибка повторится, освободите место на планшете.";
  }
  return error?.message || fallback;
}

function releasePreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  audioPreview.removeAttribute("src");
  audioPreview.hidden = true;
  audioPreview.load();
}

function setAudioPreview(blob) {
  releasePreview();
  if (!blob) return;
  previewUrl = URL.createObjectURL(blob);
  audioPreview.src = previewUrl;
  audioPreview.hidden = false;
}

function setManaging(next) {
  isManaging = next;
  manageButton.setAttribute("aria-pressed", String(isManaging));
  manageButton.setAttribute("aria-label", isManaging
    ? "Удерживайте 0,8 секунды, чтобы выйти из режима управления карточками"
    : "Удерживайте 0,8 секунды, чтобы открыть режим управления карточками");
  manageButtonLabel.textContent = isManaging ? "Выйти" : "Управление";
  manageHint.textContent = isManaging
    ? "Удерживайте кнопку 0,8 секунды, чтобы вернуться к карточкам."
    : "Чтобы изменить карточки, удерживайте кнопку 0,8 секунды.";
  managerBar.hidden = !isManaging;
  renderCards();
  showStatus(isManaging ? "Режим управления включён." : "Режим карточек.");
}

function toggleManaging() {
  setManaging(!isManaging);
}

function startHold() {
  clearTimeout(holdTimer);
  manageButton.classList.add("is-holding");
  holdTimer = window.setTimeout(() => {
    holdTimer = undefined;
    manageButton.classList.remove("is-holding");
    toggleManaging();
  }, 800);
}

function cancelHold() {
  if (holdTimer !== undefined) clearTimeout(holdTimer);
  holdTimer = undefined;
  manageButton.classList.remove("is-holding");
}

manageButton.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  startHold();
});
["pointerup", "pointercancel", "pointerleave", "lostpointercapture"].forEach((eventName) => {
  manageButton.addEventListener(eventName, cancelHold);
});
manageButton.addEventListener("contextmenu", (event) => event.preventDefault());

manageButton.addEventListener("keydown", (event) => {
  if ((event.key === " " || event.key === "Enter") && !event.repeat) {
    event.preventDefault();
    startHold();
  }
});
manageButton.addEventListener("keyup", (event) => {
  if (event.key === " " || event.key === "Enter") cancelHold();
});
manageButton.addEventListener("blur", cancelHold);

function getReadableTextColor(hexColor) {
  const hex = hexColor.replace("#", "");
  const channels = [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance > 0.179 ? "#20302b" : "#ffffff";
}

function makeCardElement(card) {
  const article = document.createElement("article");
  article.className = "card-tile";
  if (card.hidden) article.classList.add("is-hidden-card");

  const activate = document.createElement("button");
  activate.type = "button";
  activate.className = "card-face";
  activate.setAttribute("aria-label", card.label);
  activate.disabled = isManaging;
  activate.style.backgroundColor = card.backgroundColor || "#ffffff";
  activate.style.color = getReadableTextColor(card.backgroundColor || "#ffffff");

  const imageWrap = document.createElement("span");
  imageWrap.className = "card-image-wrap";
  if (card.imageBlob) {
    const image = document.createElement("img");
    image.className = "card-image";
    image.src = URL.createObjectURL(card.imageBlob);
    cardImageUrls.push(image.src);
    image.alt = "";
    imageWrap.append(image);
  } else {
    const placeholder = document.createElement("span");
    placeholder.className = "card-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.textContent = "◻";
    imageWrap.append(placeholder);
  }

  const label = document.createElement("span");
  label.className = "card-label";
  label.textContent = card.label;
  activate.append(imageWrap, label);

  if (card.audioBlob) {
    const audioMark = document.createElement("span");
    audioMark.className = "card-audio-mark";
    audioMark.setAttribute("aria-hidden", "true");
    audioMark.textContent = "♫";
    activate.append(audioMark);
  }

  activate.addEventListener("pointerdown", (event) => {
    if (isManaging) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    // Несколько почти одновременных касаний считаем одним нажатием.
    const now = performance.now();
    if (now - lastCardActivationAt < 500) return;
    lastCardActivationAt = now;

    event.preventDefault();
    activateCard(article, card);
  });
  article.append(activate);

  if (isManaging) {
    const actions = document.createElement("div");
    actions.className = "manager-actions";
    if (card.hidden) {
      const hiddenNote = document.createElement("span");
      hiddenNote.className = "hidden-card-note";
      hiddenNote.textContent = "Скрыта";
      actions.append(hiddenNote);
    }
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "Изменить";
    edit.addEventListener("click", () => openCardDialog(card));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-card";
    remove.textContent = "Удалить";
    remove.addEventListener("click", () => removeCard(card));
    actions.append(edit, remove);
    article.append(actions);
  }

  return article;
}

function renderCards() {
  cardImageUrls.forEach((url) => URL.revokeObjectURL(url));
  cardImageUrls = [];
  const displayedCards = isManaging ? cards : cards.filter((card) => !card.hidden);
  cardsGrid.replaceChildren(...displayedCards.map(makeCardElement));
  emptyState.hidden = displayedCards.length > 0;
  cardsGrid.hidden = displayedCards.length === 0;
}

function activateCard(element, card) {
  if (isManaging) return;
  const face = element.querySelector(".card-face");
  const rect = face.getBoundingClientRect();
  face.style.setProperty("--center-x", `${window.innerWidth / 2 - (rect.left + rect.width / 2)}px`);
  face.style.setProperty("--center-y", `${window.innerHeight / 2 - (rect.top + rect.height / 2)}px`);
  element.classList.remove("is-activated");
  void element.offsetWidth;
  element.classList.add("is-activated");
  window.setTimeout(() => element.classList.remove("is-activated"), 1400);

  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio.removeAttribute("src");
    activeAudio.load();
    activeAudio = null;
  }
  if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
  activeAudioUrl = null;

  if (!card.audioBlob) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      showStatus("Синтез речи недоступен в этом браузере.", true);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(card.label);
    utterance.lang = "ru-RU";
    utterance.rate = 0.9;
    utterance.pitch = 1;
    utterance.volume = 1;
    try {
      window.speechSynthesis.speak(utterance);
      showStatus(`Звучит: ${card.label}`);
    } catch (error) {
      showStatus("Не удалось озвучить карточку.", true);
    }
    return;
  }

  const audioUrl = URL.createObjectURL(card.audioBlob);
  const audio = new Audio(audioUrl);
  activeAudio = audio;
  activeAudioUrl = audioUrl;
  const release = () => {
    if (activeAudio === audio) activeAudio = null;
    if (activeAudioUrl === audioUrl) activeAudioUrl = null;
    URL.revokeObjectURL(audioUrl);
  };
  audio.addEventListener("ended", release, { once: true });
  audio.addEventListener("error", release, { once: true });
  audio.play().then(() => showStatus(`Звучит: ${card.label}`)).catch(() => {
    release();
    showStatus("Не удалось воспроизвести звук. Попробуйте ещё раз.", true);
  });
}

async function loadCards() {
  try {
    cards = await listCards();
    renderCards();
  } catch (error) {
    showStatus(friendlyError(error, "Не удалось загрузить карточки."), true);
  }
}

function resetFormState() {
  const activeRecorder = mediaRecorder;
  const wasRecording = activeRecorder && activeRecorder.state !== "inactive";
  if (wasRecording) {
    activeRecorder.__discardRecording = true;
    activeRecorder.stop();
  }
  mediaRecorder = null;
  recordingIndicator.hidden = true;
  recordButton.textContent = "● Записать голос";
  cardAudio.disabled = false;
  cardForm.reset();
  editingCard = null;
  selectedAudio = null;
  recordedAudio = null;
  releasePreview();
}

function closeCardDialog() {
  if (cardDialog.open) cardDialog.close();
  resetFormState();
}

function updateColorPalette() {
  colorPalette.querySelectorAll("[data-color]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.color === selectedCardColor));
  });
}

colorPalette.addEventListener("click", (event) => {
  const button = event.target.closest("[data-color]");
  if (!button) return;
  selectedCardColor = button.dataset.color;
  updateColorPalette();
});

function openCardDialog(card = null) {
  if (!isManaging) return;
  resetFormState();
  editingCard = card;
  dialogTitle.textContent = card ? "Изменить карточку" : "Новая карточка";
  cardLabel.value = card?.label || "";
  cardHidden.checked = Boolean(card?.hidden);
  selectedCardColor = card?.backgroundColor || "#ffffff";
  updateColorPalette();
  imageNote.textContent = card?.imageBlob
    ? "Текущая картинка сохранится, если выбрать новую."
    : "Выберите фото или картинку с устройства.";
  audioNote.textContent = card?.audioBlob
    ? "Текущий звук сохранится, если загрузить или записать новый."
    : "Можно загрузить аудиофайл или записать короткую фразу.";
  if (card?.audioBlob) setAudioPreview(card.audioBlob);
  cardDialog.showModal();
  cardLabel.focus();
}

addCardButton.addEventListener("click", () => openCardDialog());
$("#closeDialogButton").addEventListener("click", closeCardDialog);
$("#cancelButton").addEventListener("click", closeCardDialog);
cardDialog.addEventListener("cancel", () => resetFormState());
cardDialog.addEventListener("click", (event) => {
  if (event.target === cardDialog) closeCardDialog();
});

cardAudio.addEventListener("change", () => {
  selectedAudio = cardAudio.files?.[0] || null;
  recordedAudio = null;
  setAudioPreview(selectedAudio || editingCard?.audioBlob || null);
  audioNote.textContent = selectedAudio ? `Выбран файл: ${selectedAudio.name}` : "Можно загрузить аудиофайл или записать короткую фразу.";
});

cardImage.addEventListener("change", () => {
  const file = cardImage.files?.[0];
  imageNote.textContent = file ? `Выбрана картинка: ${file.name}` : "Выберите фото или картинку с устройства.";
});

recordButton.addEventListener("click", async () => {
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    audioNote.textContent = "Запись недоступна в этом браузере. Можно загрузить аудиофайл.";
    showStatus("Запись недоступна. Выберите аудиофайл.", true);
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!cardDialog.open) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const recorder = new MediaRecorder(stream);
    mediaRecorder = recorder;
    const chunks = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      stream.getTracks().forEach((track) => track.stop());
      const currentRecording = mediaRecorder === recorder;
      if (currentRecording) {
        recordingIndicator.hidden = true;
        recordButton.textContent = "● Записать ещё раз";
        cardAudio.disabled = false;
        mediaRecorder = null;
      }
      if (currentRecording && cardDialog.open && !recorder.__discardRecording && chunks.length) {
        recordedAudio = new Blob(chunks, { type: recorder.mimeType || chunks[0].type || "audio/webm" });
        selectedAudio = null;
        cardAudio.value = "";
        setAudioPreview(recordedAudio);
        audioNote.textContent = "Голос записан. Сохраните карточку, чтобы прикрепить запись.";
      }
    }, { once: true });
    recorder.addEventListener("error", () => {
      stream.getTracks().forEach((track) => track.stop());
      if (mediaRecorder === recorder) {
        recordingIndicator.hidden = true;
        cardAudio.disabled = false;
        mediaRecorder = null;
        audioNote.textContent = "Не удалось записать звук. Можно загрузить аудиофайл.";
      }
    }, { once: true });
    recorder.start();
    cardAudio.disabled = true;
    recordingIndicator.hidden = false;
    recordButton.textContent = "■ Остановить запись";
    audioNote.textContent = "Говорите. Когда закончите, нажмите «Остановить запись».";
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    audioNote.textContent = "Нет доступа к микрофону. Разрешите запись или загрузите аудиофайл.";
    showStatus(error?.name === "NotAllowedError" ? "Доступ к микрофону запрещён. Загрузите аудиофайл или разрешите запись в настройках браузера." : friendlyError(error, "Не удалось начать запись."), true);
  }
});

cardForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!isManaging || (mediaRecorder && mediaRecorder.state !== "inactive")) return;
  const label = cardLabel.value.trim();
  const imageBlob = cardImage.files?.[0] || editingCard?.imageBlob || null;
  if (!label) {
    cardLabel.focus();
    return;
  }
  if (!imageBlob) {
    imageNote.textContent = "Добавьте картинку с устройства, чтобы сохранить карточку.";
    cardImage.focus();
    return;
  }

  const audioBlob = selectedAudio || recordedAudio || editingCard?.audioBlob || null;
  const saveButton = cardForm.querySelector("[type=submit]");
  saveButton.disabled = true;
  try {
    const saved = await saveCard({
      id: editingCard?.id,
      createdAt: editingCard?.createdAt,
      label,
      hidden: cardHidden.checked,
      backgroundColor: selectedCardColor,
      imageBlob,
      audioBlob,
    });
    const cardIndex = cards.findIndex((item) => item.id === saved.id);
    if (cardIndex === -1) cards.push(saved);
    else cards[cardIndex] = saved;
    renderCards();
    closeCardDialog();
    showStatus(`Карточка «${saved.label}» сохранена.`);
  } catch (error) {
    showStatus(friendlyError(error, "Не удалось сохранить карточку."), true);
  } finally {
    saveButton.disabled = false;
  }
});

async function removeCard(card) {
  if (!isManaging || !window.confirm(`Удалить карточку «${card.label}»?`)) return;
  try {
    await deleteCard(card.id);
    cards = cards.filter((item) => item.id !== card.id);
    renderCards();
    showStatus(`Карточка «${card.label}» удалена.`);
  } catch (error) {
    showStatus(friendlyError(error, "Не удалось удалить карточку."), true);
  }
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
});

installButton.addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  installButton.hidden = true;
});

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./service-worker.js").catch((error) => {
    console.warn("Service worker registration failed", error);
  });
}

loadCards();
