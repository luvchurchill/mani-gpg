"use strict";

const MESSAGE_REGEX =
  /-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/g;
const PUBLIC_KEY_REGEX =
  /-----BEGIN PGP PUBLIC KEY BLOCK-----[\s\S]*?-----END PGP PUBLIC KEY BLOCK-----/g;

const STORAGE_KEYS = {
  PRIVATE_KEY: "privateKeyArmored",
  CONTACTS: "contacts",
  PREFS: "prefs"
};

const DEFAULT_PREFS = {
  inlineInject: true
};

let scanScheduled = false;
let inlineInjectionEnabled = true;
let injectionObserver = null;
const chromeCall = (fn, ...args) =>
  new Promise((resolve, reject) => {
    fn(...args, (result) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(err);
      } else {
        resolve(result);
      }
    });
  });
const storageGet = (keys) =>
  chromeCall(chrome.storage.local.get.bind(chrome.storage.local), keys);
const storageSet = (items) =>
  chromeCall(chrome.storage.local.set.bind(chrome.storage.local), items);

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize);
} else {
  initialize();
}

async function initialize() {
  await loadPrefs();
  setupMessageListener();
  if (inlineInjectionEnabled) {
    scanPage();
    observeMutations();
    setupComposerHelpers();
  }
}

function setupMessageListener() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "scan-public-keys") {
      const keys = collectArmoredBlocks(PUBLIC_KEY_REGEX);
      sendResponse({ keys });
      return true;
    }
    if (message.type === "set-inline-injection") {
      setInlineInjection(!!message.enabled);
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    if (changes[STORAGE_KEYS.PREFS]) {
      const prefs = changes[STORAGE_KEYS.PREFS].newValue || {};
      setInlineInjection(prefs.inlineInject !== false);
    }
  });
}

function observeMutations() {
  if (injectionObserver) {
    return;
  }
  injectionObserver = new MutationObserver(() => {
    if (scanScheduled) {
      return;
    }
    scanScheduled = true;
    setTimeout(() => {
      scanScheduled = false;
      if (!inlineInjectionEnabled) {
        return;
      }
      scanPage();
      setupComposerHelpers();
    }, 400);
  });
  injectionObserver.observe(document.body, { childList: true, subtree: true });
}

function scanPage() {
  if (!inlineInjectionEnabled) {
    return;
  }
  const text = document.body.innerText || "";
  const messageBlocks = text.match(MESSAGE_REGEX) || [];
  const publicKeyBlocks = text.match(PUBLIC_KEY_REGEX) || [];
  messageBlocks.forEach((block) => injectBlock(block, "message"));
  publicKeyBlocks.forEach((block) => injectBlock(block, "publicKey"));
}

function findCandidateElements() {
  return Array.from(
    document.querySelectorAll("pre, code, blockquote, p, div, article, section")
  );
}

function injectBlock(block, type) {
  const anchor = findAnchorForBlock(block);
  if (!anchor) {
    return;
  }
  const blockId = hashBlock(block);
  if (anchorHasBlock(anchor, blockId)) {
    return;
  }
  markAnchorBlock(anchor, blockId);
  if (type === "message") {
    injectMessageTools(anchor, normalizeArmored(block));
    return;
  }
  injectPublicKeyTools(anchor, normalizeArmored(block));
}

function findAnchorForBlock(block) {
  const candidates = findCandidateElements();
  let best = null;
  let bestLength = Infinity;
  for (const element of candidates) {
    const quickText = element.textContent || "";
    if (!quickText.includes("PGP")) {
      continue;
    }
    const text = element.innerText || element.textContent || "";
    if (!text.includes(block)) {
      continue;
    }
    const length = text.length;
    if (length < bestLength) {
      best = element;
      bestLength = length;
    }
  }
  return best;
}

function anchorHasBlock(anchor, blockId) {
  const raw = anchor.dataset.maniGpgBlocks;
  if (!raw) {
    return false;
  }
  return raw.split(",").includes(blockId);
}

function markAnchorBlock(anchor, blockId) {
  const raw = anchor.dataset.maniGpgBlocks;
  const ids = raw ? raw.split(",") : [];
  if (!ids.includes(blockId)) {
    ids.push(blockId);
    anchor.dataset.maniGpgBlocks = ids.join(",");
  }
}

function hashBlock(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash << 5) - hash + text.charCodeAt(i);
    hash |= 0;
  }
  return `b${Math.abs(hash)}`;
}

function normalizeArmored(text) {
  return text.replace(/\r/g, "").trim();
}

function injectMessageTools(anchor, armored) {
  const panel = document.createElement("div");
  panel.className = "mani-gpg-panel";
  const actions = document.createElement("div");
  actions.className = "mani-gpg-actions";
  const decryptBtn = document.createElement("button");
  decryptBtn.className = "mani-gpg-btn";
  decryptBtn.textContent = "Decrypt";
  const output = document.createElement("div");
  output.className = "mani-gpg-output";
  output.style.display = "none";
  const error = document.createElement("div");
  error.className = "mani-gpg-error";
  decryptBtn.addEventListener("click", async () => {
    clearInlineStatus(error, output);
    if (!ensureOpenPgp(error)) {
      return;
    }
    try {
      const decryptedKey = await getDecryptedPrivateKey();
      const message = await window.openpgp.readMessage({
        armoredMessage: armored
      });
      const result = await window.openpgp.decrypt({
        message,
        decryptionKeys: decryptedKey
      });
      output.textContent = result.data;
      output.style.display = "block";
    } catch (err) {
      error.textContent = normalizeError(err);
    }
  });
  actions.appendChild(decryptBtn);
  panel.appendChild(actions);
  panel.appendChild(output);
  panel.appendChild(error);
  anchor.insertAdjacentElement("afterend", panel);
}

function injectPublicKeyTools(anchor, armored) {
  const panel = document.createElement("div");
  panel.className = "mani-gpg-panel";
  const actions = document.createElement("div");
  actions.className = "mani-gpg-actions";
  const importBtn = document.createElement("button");
  importBtn.className = "mani-gpg-btn";
  importBtn.textContent = "Import Public Key";
  const error = document.createElement("div");
  error.className = "mani-gpg-error";
  importBtn.addEventListener("click", async () => {
    clearInlineStatus(error, null);
    if (!ensureOpenPgp(error)) {
      return;
    }
    const name =
      window.prompt("Name this contact:", "Imported from Manifold") ||
      "Imported from Manifold";
    try {
      const key = await window.openpgp.readKey({ armoredKey: armored });
      const fingerprint = key.getFingerprint();
      const { contacts = [] } = await storageGet(STORAGE_KEYS.CONTACTS);
      if (contacts.some((item) => item.fingerprint === fingerprint)) {
        error.textContent = "That key is already imported.";
        return;
      }
      contacts.push({
        id: crypto.randomUUID(),
        name,
        fingerprint,
        armored
      });
      await storageSet({ [STORAGE_KEYS.CONTACTS]: contacts });
      error.textContent = "Contact imported.";
    } catch (err) {
      error.textContent = normalizeError(err);
    }
  });
  actions.appendChild(importBtn);
  panel.appendChild(actions);
  panel.appendChild(error);
  anchor.insertAdjacentElement("afterend", panel);
}

function collectArmoredBlocks(regex) {
  const text = document.body.innerText || "";
  return text.match(regex) || [];
}

async function loadPrefs() {
  const data = await storageGet(STORAGE_KEYS.PREFS);
  const prefs = { ...DEFAULT_PREFS, ...(data[STORAGE_KEYS.PREFS] || {}) };
  inlineInjectionEnabled = prefs.inlineInject !== false;
}

function setInlineInjection(enabled) {
  if (inlineInjectionEnabled === enabled) {
    return;
  }
  inlineInjectionEnabled = enabled;
  if (inlineInjectionEnabled) {
    scanPage();
    observeMutations();
    setupComposerHelpers();
  } else {
    if (injectionObserver) {
      injectionObserver.disconnect();
      injectionObserver = null;
    }
    removeInjectedUi();
  }
}

function removeInjectedUi() {
  document
    .querySelectorAll(".mani-gpg-panel, .mani-gpg-composer, .mani-gpg-overlay")
    .forEach((node) => node.remove());
  document
    .querySelectorAll("[data-mani-gpg-blocks]")
    .forEach((node) => node.removeAttribute("data-mani-gpg-blocks"));
  document
    .querySelectorAll("[data-mani-gpg-composer]")
    .forEach((node) => node.removeAttribute("data-mani-gpg-composer"));
}

async function getDecryptedPrivateKey() {
  const data = await storageGet(STORAGE_KEYS.PRIVATE_KEY);
  const armored = data[STORAGE_KEYS.PRIVATE_KEY];
  if (!armored) {
    throw new Error("No private key imported.");
  }
  const privateKey = await window.openpgp.readPrivateKey({
    armoredKey: armored
  });
  if (privateKey.isDecrypted && privateKey.isDecrypted()) {
    return privateKey;
  }
  const passphrase = window.prompt("Enter your private key passphrase:");
  if (!passphrase) {
    throw new Error("Passphrase required.");
  }
  return window.openpgp.decryptKey({ privateKey, passphrase });
}

function ensureOpenPgp(errorEl) {
  if (!window.openpgp || window.openpgp._missing) {
    if (errorEl) {
      errorEl.textContent =
        "OpenPGP library missing. Replace lib/openpgp.min.js.";
    }
    return false;
  }
  return true;
}

function normalizeError(err) {
  if (!err) {
    return "Unknown error.";
  }
  const message = err.message || String(err);
  if (message.includes("No private key imported")) {
    return "No private key imported.";
  }
  if (message.toLowerCase().includes("passphrase")) {
    return "Incorrect passphrase.";
  }
  if (message.toLowerCase().includes("decrypt")) {
    return "Message not addressed to your key.";
  }
  if (message.toLowerCase().includes("armor")) {
    return "Malformed armored text.";
  }
  return message;
}

function clearInlineStatus(errorEl, outputEl) {
  if (errorEl) {
    errorEl.textContent = "";
  }
  if (outputEl) {
    outputEl.textContent = "";
    outputEl.style.display = "none";
  }
}

function setupComposerHelpers() {
  if (!inlineInjectionEnabled) {
    return;
  }
  const inputs = Array.from(
    document.querySelectorAll("textarea, [contenteditable='true']")
  );
  inputs.forEach((input) => {
    if (input.closest(".mani-gpg-modal, .mani-gpg-overlay, .mani-gpg-panel")) {
      return;
    }
    if (input.dataset.maniGpgComposer) {
      return;
    }
    input.dataset.maniGpgComposer = "true";
    const helper = document.createElement("div");
    helper.className = "mani-gpg-composer";
    const button = document.createElement("button");
    button.className = "mani-gpg-btn";
    button.textContent = "Encrypted reply";
    button.addEventListener("click", () => openComposerModal(input));
    helper.appendChild(button);
    input.insertAdjacentElement("afterend", helper);
  });
}

async function openComposerModal(targetInput) {
  if (!ensureOpenPgp()) {
    return;
  }
  const { contacts = [] } = await storageGet(STORAGE_KEYS.CONTACTS);
  const overlay = document.createElement("div");
  overlay.className = "mani-gpg-overlay";
  const modal = document.createElement("div");
  modal.className = "mani-gpg-modal";
  modal.innerHTML = "<strong>Encrypt reply</strong>";

  const select = document.createElement("select");
  if (!contacts.length) {
    const option = document.createElement("option");
    option.textContent = "No contacts available";
    select.appendChild(option);
    select.disabled = true;
  } else {
    contacts.forEach((contact) => {
      const option = document.createElement("option");
      option.value = contact.id;
      option.textContent = `${contact.name} (${formatFingerprint(
        contact.fingerprint
      )})`;
      select.appendChild(option);
    });
  }

  const textarea = document.createElement("textarea");
  textarea.rows = 5;
  textarea.placeholder = "Plaintext reply...";

  const actions = document.createElement("div");
  actions.className = "mani-gpg-actions";
  const insertBtn = document.createElement("button");
  insertBtn.className = "mani-gpg-btn";
  insertBtn.textContent = "Encrypt + Insert";
  const cancelBtn = document.createElement("button");
  cancelBtn.className = "mani-gpg-btn";
  cancelBtn.textContent = "Cancel";
  actions.appendChild(insertBtn);
  actions.appendChild(cancelBtn);

  const output = document.createElement("textarea");
  output.rows = 5;
  output.readOnly = true;
  output.placeholder = "Ciphertext will appear here if insert fails.";
  output.style.display = "none";

  const copyBtn = document.createElement("button");
  copyBtn.className = "mani-gpg-btn";
  copyBtn.textContent = "Copy ciphertext";
  copyBtn.style.display = "none";

  const error = document.createElement("div");
  error.className = "mani-gpg-error";

  insertBtn.addEventListener("click", async () => {
    error.textContent = "";
    if (!contacts.length) {
      error.textContent = "Add a contact first.";
      return;
    }
    const plaintext = textarea.value.trim();
    if (!plaintext) {
      error.textContent = "Enter text to encrypt.";
      return;
    }
    try {
      const contact = contacts.find((c) => c.id === select.value);
      const key = await window.openpgp.readKey({
        armoredKey: contact.armored
      });
      const message = await window.openpgp.createMessage({ text: plaintext });
      const encrypted = await window.openpgp.encrypt({
        message,
        encryptionKeys: key,
        format: "armored"
      });
      const armored = coerceArmored(encrypted);
      const inserted = insertCiphertext(targetInput, armored);
      if (inserted) {
        overlay.remove();
        return;
      }
      output.value = armored;
      output.style.display = "block";
      copyBtn.style.display = "inline-flex";
      error.textContent = "Unable to insert. Copy ciphertext manually.";
    } catch (err) {
      error.textContent = normalizeError(err);
    }
  });

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(output.value);
      error.textContent = "Copied to clipboard.";
    } catch (err) {
      error.textContent = "Clipboard copy failed.";
    }
  });

  cancelBtn.addEventListener("click", () => overlay.remove());

  modal.appendChild(select);
  modal.appendChild(textarea);
  modal.appendChild(output);
  modal.appendChild(actions);
  modal.appendChild(copyBtn);
  modal.appendChild(error);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
}

function insertCiphertext(target, ciphertext) {
  if (!target) {
    return false;
  }
  const normalized = normalizeArmored(ciphertext);
  if ("value" in target) {
    const current = target.value || "";
    target.value = current ? `${current}\n\n${normalized}` : normalized;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  if (target.isContentEditable) {
    const insertText = wrapInCodeFence(normalized);
    target.focus();
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    let inserted = false;
    if (document.queryCommandSupported?.("insertText")) {
      inserted = document.execCommand("insertText", false, insertText);
    }
    if (!inserted) {
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(false);
      range.insertNode(document.createTextNode(insertText));
    }
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  return false;
}

function formatFingerprint(fingerprint) {
  if (!fingerprint) {
    return "";
  }
  return fingerprint.match(/.{1,4}/g).join(" ");
}

function coerceArmored(value) {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value.data === "string") {
    return value.data;
  }
  return String(value);
}

function wrapInCodeFence(text) {
  return `\n\n\`\`\`\n${text}\n\`\`\`\n`;
}
