"use strict";

const MESSAGE_REGEX =
  /-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/g;
const PUBLIC_KEY_REGEX =
  /-----BEGIN PGP PUBLIC KEY BLOCK-----[\s\S]*?-----END PGP PUBLIC KEY BLOCK-----/g;

const STORAGE_KEYS = {
  PRIVATE_KEY: "privateKeyArmored",
  CONTACTS: "contacts"
};

let scanScheduled = false;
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

function initialize() {
  scanPage();
  observeMutations();
  setupMessageListener();
  setupComposerHelpers();
}

function setupMessageListener() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "scan-public-keys") {
      const keys = collectArmoredBlocks(PUBLIC_KEY_REGEX);
      sendResponse({ keys });
      return true;
    }
    return false;
  });
}

function observeMutations() {
  const observer = new MutationObserver(() => {
    if (scanScheduled) {
      return;
    }
    scanScheduled = true;
    setTimeout(() => {
      scanScheduled = false;
      scanPage();
      setupComposerHelpers();
    }, 400);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function scanPage() {
  const candidates = findCandidateElements();
  candidates.forEach((element) => {
    if (element.dataset.maniGpgScanned) {
      return;
    }
    const text = element.textContent || "";
    if (!text.includes("-----BEGIN PGP")) {
      return;
    }
    const messageBlocks = text.match(MESSAGE_REGEX) || [];
    const publicKeyBlocks = text.match(PUBLIC_KEY_REGEX) || [];
    if (!messageBlocks.length && !publicKeyBlocks.length) {
      return;
    }
    element.dataset.maniGpgScanned = "true";
    messageBlocks.forEach((block) => injectMessageTools(element, block));
    publicKeyBlocks.forEach((block) => injectPublicKeyTools(element, block));
  });
}

function findCandidateElements() {
  return Array.from(
    document.querySelectorAll("pre, code, blockquote, p, div")
  );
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
  const inputs = Array.from(
    document.querySelectorAll("textarea, [contenteditable='true']")
  );
  inputs.forEach((input) => {
    if (input.dataset.maniGpgComposer) {
      return;
    }
    input.dataset.maniGpgComposer = "true";
    const helper = document.createElement("div");
    helper.className = "mani-gpg-composer";
    const button = document.createElement("button");
    button.className = "mani-gpg-btn";
    button.textContent = "Encrypt reply";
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
        encryptionKeys: key
      });
      insertCiphertext(targetInput, encrypted);
      overlay.remove();
    } catch (err) {
      error.textContent = normalizeError(err);
    }
  });

  cancelBtn.addEventListener("click", () => overlay.remove());

  modal.appendChild(select);
  modal.appendChild(textarea);
  modal.appendChild(actions);
  modal.appendChild(error);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
}

function insertCiphertext(target, ciphertext) {
  if (!target) {
    return;
  }
  if ("value" in target) {
    const current = target.value || "";
    target.value = current ? `${current}\n\n${ciphertext}` : ciphertext;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (target.isContentEditable) {
    target.textContent = target.textContent
      ? `${target.textContent}\n\n${ciphertext}`
      : ciphertext;
    target.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function formatFingerprint(fingerprint) {
  if (!fingerprint) {
    return "";
  }
  return fingerprint.match(/.{1,4}/g).join(" ");
}
