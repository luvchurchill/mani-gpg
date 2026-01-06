"use strict";

const CRYPTO_MODES = {
  PGP: "pgp",
  AGE: "age"
};

const STORAGE_KEYS = {
  PRIVATE_KEY: "privateKeyArmored",
  PRIVATE_FINGERPRINT: "privateKeyFingerprint",
  AGE_PRIVATE_KEY: "agePrivateKey",
  CONTACTS: "contacts",
  PREFS: "prefs"
};

const MESSAGE_REGEX =
  /-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/;
const AGE_MESSAGE_REGEX =
  /-----BEGIN AGE ENCRYPTED FILE-----[\s\S]*?-----END AGE ENCRYPTED FILE-----/;
const AGE_RECIPIENT_REGEX = /age1[0-9a-z]{30,}/;

const DEFAULT_PREFS = {
  rememberPassphrase: false,
  inlineInject: true
};

const state = {
  privateKeyArmored: "",
  privateKeyFingerprint: "",
  publicKeyArmored: "",
  agePrivateKey: "",
  ageRecipient: "",
  contacts: [],
  prefs: { ...DEFAULT_PREFS },
  cachedPassphrase: null
};

const ui = {};
const chromeCall = (fn, ...args) =>
  new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.runtime) {
      resolve(undefined);
      return;
    }
    const safeReject = (err) => {
      if (isContextInvalidated(err)) {
        resolve(undefined);
        return;
      }
      reject(err);
    };
    try {
      fn(...args, (result) => {
        try {
          const err = chrome.runtime.lastError;
          if (err) {
            safeReject(err);
            return;
          }
          resolve(result);
        } catch (err) {
          safeReject(err);
        }
      });
    } catch (err) {
      safeReject(err);
    }
  });
const storageGet = (keys) =>
  chromeCall(chrome.storage.local.get.bind(chrome.storage.local), keys);
const storageSet = (items) =>
  chromeCall(chrome.storage.local.set.bind(chrome.storage.local), items);
const tabsQuery = (queryInfo) =>
  chromeCall(chrome.tabs.query.bind(chrome.tabs), queryInfo);
const tabsSendMessage = (tabId, message) =>
  chromeCall(chrome.tabs.sendMessage.bind(chrome.tabs), tabId, message);

function isContextInvalidated(err) {
  const message = String(err?.message || err || "");
  return message.includes("Extension context invalidated");
}

document.addEventListener("DOMContentLoaded", () => {
  cacheUi();
  bindUi();
  initialize();
});

function cacheUi() {
  ui.domainStatus = document.getElementById("domain-status");
  ui.disabledOverlay = document.getElementById("disabled-overlay");
  ui.tabs = Array.from(document.querySelectorAll(".tab-button"));
  ui.panels = Array.from(document.querySelectorAll(".tab-panel"));

  ui.recipientList = document.getElementById("recipient-list");
  ui.encryptInput = document.getElementById("encrypt-input");
  ui.encryptOutput = document.getElementById("encrypt-output");
  ui.encryptBtn = document.getElementById("encrypt-btn");
  ui.encryptStatus = document.getElementById("encrypt-status");
  ui.encryptCopy = document.getElementById("copy-encrypt");
  ui.signMessage = document.getElementById("sign-message");
  ui.signNote = document.getElementById("sign-note");

  ui.decryptInput = document.getElementById("decrypt-input");
  ui.decryptOutput = document.getElementById("decrypt-output");
  ui.decryptBtn = document.getElementById("decrypt-btn");
  ui.decryptStatus = document.getElementById("decrypt-status");
  ui.decryptCopy = document.getElementById("copy-decrypt");

  ui.privateKeyStatus = document.getElementById("private-key-status");
  ui.privateKeyInput = document.getElementById("private-key-input");
  ui.privateKeyBtn = document.getElementById("import-private-btn");
  ui.privateKeyFile = document.getElementById("import-private-file");
  ui.exportPrivateBtn = document.getElementById("export-private-btn");
  ui.publicKeyOutput = document.getElementById("public-key-output");
  ui.copyPublicKey = document.getElementById("copy-public-key");
  ui.genName = document.getElementById("gen-name");
  ui.genEmail = document.getElementById("gen-email");
  ui.genPassphrase = document.getElementById("gen-passphrase");
  ui.generateKeypair = document.getElementById("generate-keypair");
  ui.agePrivateKeyStatus = document.getElementById("age-private-key-status");
  ui.agePrivateKeyInput = document.getElementById("age-private-key-input");
  ui.agePrivateKeyBtn = document.getElementById("import-age-private-btn");
  ui.exportAgePrivateBtn = document.getElementById("export-age-private-btn");
  ui.ageRecipientOutput = document.getElementById("age-recipient-output");
  ui.copyAgeRecipient = document.getElementById("copy-age-recipient");

  ui.contactName = document.getElementById("contact-name");
  ui.contactKeyInput = document.getElementById("contact-key-input");
  ui.contactBtn = document.getElementById("import-contact-btn");
  ui.contactFile = document.getElementById("import-contact-file");

  ui.contactsList = document.getElementById("contacts-list");
  ui.contactsStatus = document.getElementById("contacts-status");
  ui.scanPageKeys = document.getElementById("scan-page-keys");
  ui.pageKeysResults = document.getElementById("page-keys-results");
  ui.exportContacts = document.getElementById("export-contacts");

  ui.rememberPassphrase = document.getElementById("remember-passphrase");
  ui.clearPassphrase = document.getElementById("clear-passphrase");
  ui.settingsStatus = document.getElementById("settings-status");
  ui.inlineInjectToggle = document.getElementById("inline-inject-toggle");
}

function bindUi() {
  ui.tabs.forEach((tab) =>
    tab.addEventListener("click", () => switchTab(tab.dataset.tab))
  );
  ui.encryptBtn.addEventListener("click", onEncrypt);
  ui.recipientList.addEventListener("change", updateSignAvailability);
  ui.decryptBtn.addEventListener("click", onDecrypt);
  ui.encryptCopy.addEventListener("click", () =>
    copyToClipboard(ui.encryptOutput.value, ui.encryptStatus)
  );
  ui.decryptCopy.addEventListener("click", () =>
    copyToClipboard(ui.decryptOutput.value, ui.decryptStatus)
  );
  ui.privateKeyBtn.addEventListener("click", onImportPrivateKey);
  ui.privateKeyFile.addEventListener("change", onImportPrivateFile);
  ui.exportPrivateBtn.addEventListener("click", onExportPrivateKey);
  ui.copyPublicKey.addEventListener("click", onCopyPublicKey);
  ui.generateKeypair.addEventListener("click", onGenerateKeypair);
  ui.agePrivateKeyBtn.addEventListener("click", onImportAgePrivateKey);
  ui.exportAgePrivateBtn.addEventListener("click", onExportAgePrivateKey);
  ui.copyAgeRecipient.addEventListener("click", onCopyAgeRecipient);
  ui.contactBtn.addEventListener("click", onImportContact);
  ui.contactFile.addEventListener("change", onImportContactFile);
  ui.scanPageKeys.addEventListener("click", onScanPageKeys);
  ui.exportContacts.addEventListener("click", onExportContacts);
  ui.rememberPassphrase.addEventListener("change", onRememberPassphraseChange);
  ui.inlineInjectToggle.addEventListener("change", onInlineInjectChange);
  ui.clearPassphrase.addEventListener("click", () => {
    state.cachedPassphrase = null;
    setStatus(ui.settingsStatus, "Cached passphrase cleared.", "success");
  });
}

async function initialize() {
  await loadState();
  renderAll();
  const isActive = await checkActiveDomain();
  setDomainState(isActive);
}

function switchTab(tabId) {
  ui.tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabId);
  });
  ui.panels.forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabId}`);
  });
}

async function loadState() {
  const data = await storageGet([
    STORAGE_KEYS.PRIVATE_KEY,
    STORAGE_KEYS.PRIVATE_FINGERPRINT,
    STORAGE_KEYS.AGE_PRIVATE_KEY,
    STORAGE_KEYS.CONTACTS,
    STORAGE_KEYS.PREFS
  ]);
  state.privateKeyArmored = data[STORAGE_KEYS.PRIVATE_KEY] || "";
  state.privateKeyFingerprint = data[STORAGE_KEYS.PRIVATE_FINGERPRINT] || "";
  state.agePrivateKey = data[STORAGE_KEYS.AGE_PRIVATE_KEY] || "";
  const { contacts, changed } = normalizeContacts(
    data[STORAGE_KEYS.CONTACTS] || []
  );
  state.contacts = contacts;
  if (changed) {
    await storageSet({
      [STORAGE_KEYS.CONTACTS]: contacts
    });
  }
  state.prefs = { ...DEFAULT_PREFS, ...(data[STORAGE_KEYS.PREFS] || {}) };
  ui.rememberPassphrase.checked = !!state.prefs.rememberPassphrase;
  ui.inlineInjectToggle.checked = state.prefs.inlineInject !== false;
}

async function savePrefs() {
  await storageSet({
    [STORAGE_KEYS.PREFS]: state.prefs
  });
}

function renderAll() {
  renderRecipients();
  renderContacts();
  renderPrivateKeyStatus();
  renderAgeKeyStatus();
  refreshPublicKeyDisplay();
  refreshAgeRecipientDisplay();
  updateSignAvailability();
}

function renderRecipients() {
  ui.recipientList.innerHTML = "";
  if (!state.contacts.length) {
    ui.recipientList.textContent = "No contacts yet.";
    ui.recipientList.classList.add("muted");
    return;
  }
  ui.recipientList.classList.remove("muted");
  state.contacts.forEach((contact) => {
    const label = document.createElement("label");
    label.className = "checkbox contact-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = contact.id;
    const meta = document.createElement("div");
    meta.className = "contact-meta";
    const name = document.createElement("div");
    const nameText = (contact.name || "").trim() || "Unnamed contact";
    name.textContent = nameText;
    const fingerprint = document.createElement("div");
    fingerprint.className = "muted";
    fingerprint.textContent = formatContactMeta(contact);
    meta.appendChild(name);
    meta.appendChild(fingerprint);
    label.appendChild(checkbox);
    label.appendChild(meta);
    ui.recipientList.appendChild(label);
  });
  updateSignAvailability();
}

function renderContacts() {
  ui.contactsList.innerHTML = "";
  if (!state.contacts.length) {
    ui.contactsList.textContent = "No contacts yet.";
    ui.contactsList.classList.add("muted");
    return;
  }
  ui.contactsList.classList.remove("muted");
  state.contacts.forEach((contact) => {
    const item = document.createElement("div");
    item.className = "contact-item";
    const meta = document.createElement("div");
    meta.className = "contact-meta";
    const name = document.createElement("div");
    const nameText = (contact.name || "").trim() || "Unnamed contact";
    name.textContent = nameText;
    const fingerprint = document.createElement("div");
    fingerprint.className = "muted";
    fingerprint.textContent = formatContactMeta(contact);
    meta.appendChild(name);
    meta.appendChild(fingerprint);

    const actions = document.createElement("div");
    actions.className = "contact-actions";
    const editBtn = document.createElement("button");
    editBtn.className = "ghost";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => onEditContact(contact.id));
    const deleteBtn = document.createElement("button");
    deleteBtn.className = "ghost";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => onDeleteContact(contact.id));
    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);

    item.appendChild(meta);
    item.appendChild(actions);
    ui.contactsList.appendChild(item);
  });
}

function renderPrivateKeyStatus() {
  if (state.privateKeyArmored) {
    ui.privateKeyStatus.textContent = state.privateKeyFingerprint
      ? `Private key imported (${formatFingerprint(state.privateKeyFingerprint)})`
      : "Private key imported.";
  } else {
    ui.privateKeyStatus.textContent = "No private key imported.";
  }
}

function renderAgeKeyStatus() {
  if (state.agePrivateKey) {
    ui.agePrivateKeyStatus.textContent = "Age secret key imported.";
  } else {
    ui.agePrivateKeyStatus.textContent = "No age secret key imported.";
  }
}

function setDomainState(isActive) {
  if (isActive) {
    ui.domainStatus.textContent = "Active on manifold.markets";
    ui.domainStatus.style.background = "#d7efe7";
    ui.disabledOverlay.classList.add("hidden");
    setControlsDisabled(false);
  } else {
    ui.domainStatus.textContent = "Disabled outside manifold.markets";
    ui.domainStatus.style.background = "#f1d8c7";
    ui.disabledOverlay.classList.remove("hidden");
    setControlsDisabled(true);
  }
}

function setControlsDisabled(disabled) {
  document
    .querySelectorAll("input, textarea, button")
    .forEach((el) => (el.disabled = disabled));
}

async function checkActiveDomain() {
  const tabs = await tabsQuery({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.url) {
    return false;
  }
  return isManifoldUrl(activeTab.url);
}

function isManifoldUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "manifold.markets" ||
      parsed.hostname === "www.manifold.markets"
    );
  } catch (err) {
    return false;
  }
}

async function onEncrypt() {
  setStatus(ui.encryptStatus, "");
  const plaintext = ui.encryptInput.value.trim();
  if (!plaintext) {
    setStatus(ui.encryptStatus, "Enter plaintext to encrypt.", "error");
    return;
  }
  const recipients = getSelectedRecipients();
  if (!recipients.length) {
    setStatus(ui.encryptStatus, "Select at least one contact.", "error");
    return;
  }
  const mode = recipients[0].type || CRYPTO_MODES.PGP;
  const mixed = recipients.some(
    (contact) => (contact.type || CRYPTO_MODES.PGP) !== mode
  );
  if (mixed) {
    setStatus(
      ui.encryptStatus,
      "Cannot mix PGP and age recipients in one message.",
      "error"
    );
    return;
  }
  try {
    if (mode === CRYPTO_MODES.AGE) {
      if (!ensureAge(ui.encryptStatus)) {
        return;
      }
      const encrypter = new window.age.Encrypter();
      recipients.forEach((contact) => encrypter.addRecipient(contact.recipient));
      const ciphertext = await encrypter.encrypt(plaintext);
      ui.encryptOutput.value = window.age.armor.encode(ciphertext);
      setStatus(ui.encryptStatus, "Message encrypted.", "success");
      return;
    }
    if (!ensureOpenPgp(ui.encryptStatus)) {
      return;
    }
    const publicKeys = await Promise.all(
      recipients.map((contact) =>
        window.openpgp.readKey({ armoredKey: contact.armored })
      )
    );
    const message = await window.openpgp.createMessage({ text: plaintext });
    let signingKey;
    if (ui.signMessage.checked) {
      signingKey = await getDecryptedPrivateKey();
    }
    const encryptedResult = await window.openpgp.encrypt({
      message,
      encryptionKeys: publicKeys,
      signingKeys: signingKey,
      format: "armored"
    });
    ui.encryptOutput.value = coerceArmored(encryptedResult);
    setStatus(ui.encryptStatus, "Message encrypted.", "success");
  } catch (err) {
    setStatus(
      ui.encryptStatus,
      normalizeError(err, mode),
      "error"
    );
  }
}

async function onDecrypt() {
  setStatus(ui.decryptStatus, "");
  const armored = normalizeArmored(ui.decryptInput.value);
  if (!armored) {
    setStatus(ui.decryptStatus, "Paste ciphertext to decrypt.", "error");
    return;
  }
  try {
    const detected = detectMessageMode(armored);
    if (detected === CRYPTO_MODES.AGE) {
      if (!ensureAge(ui.decryptStatus)) {
        return;
      }
      const identity = await getAgePrivateKey();
      const normalized = extractAgeMessage(armored);
      const decoded = window.age.armor.decode(normalized);
      const decrypter = new window.age.Decrypter();
      decrypter.addIdentity(identity);
      const result = await decrypter.decrypt(decoded, "text");
      ui.decryptOutput.value = result;
      setStatus(ui.decryptStatus, "Message decrypted.", "success");
      return;
    }
    if (!ensureOpenPgp(ui.decryptStatus)) {
      return;
    }
    const decryptedKey = await getDecryptedPrivateKey();
    const normalized = extractArmoredMessage(armored);
    const message = await window.openpgp.readMessage({
      armoredMessage: normalized
    });
    const result = await window.openpgp.decrypt({
      message,
      decryptionKeys: decryptedKey
    });
    ui.decryptOutput.value = result.data;
    setStatus(ui.decryptStatus, "Message decrypted.", "success");
  } catch (err) {
    setStatus(
      ui.decryptStatus,
      normalizeError(err, detectMessageMode(armored)),
      "error"
    );
  }
}

async function onImportPrivateKey() {
  setStatus(ui.contactsStatus, "");
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  const armored = normalizeArmored(ui.privateKeyInput.value);
  if (!armored) {
    setStatus(ui.contactsStatus, "Paste a private key to import.", "error");
    return;
  }
  try {
    const key = await window.openpgp.readPrivateKey({ armoredKey: armored });
    const fingerprint = key.getFingerprint();
    await storageSet({
      [STORAGE_KEYS.PRIVATE_KEY]: armored,
      [STORAGE_KEYS.PRIVATE_FINGERPRINT]: fingerprint
    });
    state.privateKeyArmored = armored;
    state.privateKeyFingerprint = fingerprint;
    state.publicKeyArmored = "";
    ui.privateKeyInput.value = "";
    renderPrivateKeyStatus();
    await refreshPublicKeyDisplay();
    setStatus(ui.contactsStatus, "Private key imported.", "success");
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

async function onImportPrivateFile(event) {
  const file = event.target.files[0];
  if (!file) {
    return;
  }
  const text = await file.text();
  ui.privateKeyInput.value = text;
  event.target.value = "";
}

async function onImportContact() {
  setStatus(ui.contactsStatus, "");
  const armored = normalizeArmored(ui.contactKeyInput.value);
  if (!armored) {
    setStatus(
      ui.contactsStatus,
      "Paste a public key or age recipient to import.",
      "error"
    );
    return;
  }
  try {
    if (looksLikeAgeSecretKey(armored)) {
      setStatus(
        ui.contactsStatus,
        "Warning: that looks like an AGE secret key. Do not share it. Use the age Secret Key section above.",
        "error"
      );
      return;
    }
    if (looksLikePrivateKey(armored)) {
      setStatus(
        ui.contactsStatus,
        "Warning: that looks like a PRIVATE key. Do not share it. Use the Private Key section above.",
        "error"
      );
      return;
    }
    const hasPgpArmor = /BEGIN PGP/.test(armored);
    const recipient = hasPgpArmor ? "" : extractAgeRecipient(armored);
    if (recipient) {
      if (
        state.contacts.some(
          (c) => c.type === CRYPTO_MODES.AGE && c.recipient === recipient
        )
      ) {
        setStatus(ui.contactsStatus, "That public key is already imported.", "error");
        return;
      }
      const name = ui.contactName.value.trim() || "Unnamed contact";
      const newContact = {
        id: crypto.randomUUID(),
        name,
        type: CRYPTO_MODES.AGE,
        recipient
      };
      state.contacts = [...state.contacts, newContact];
      await storageSet({
        [STORAGE_KEYS.CONTACTS]: state.contacts
      });
      ui.contactName.value = "";
      ui.contactKeyInput.value = "";
      renderRecipients();
      renderContacts();
      setStatus(ui.contactsStatus, "Contact imported.", "success");
      return;
    }
    if (!hasPgpArmor) {
      setStatus(
        ui.contactsStatus,
        "Paste a valid public key or age recipient.",
        "error"
      );
      return;
    }
    if (!ensureOpenPgp(ui.contactsStatus)) {
      return;
    }
    const key = await window.openpgp.readKey({ armoredKey: armored });
    const fingerprint = key.getFingerprint();
    if (state.contacts.some((c) => c.fingerprint === fingerprint)) {
      setStatus(ui.contactsStatus, "That public key is already imported.", "error");
      return;
    }
    const name = ui.contactName.value.trim() || "Unnamed contact";
    const newContact = {
      id: crypto.randomUUID(),
      name,
      type: CRYPTO_MODES.PGP,
      fingerprint,
      armored
    };
    state.contacts = [...state.contacts, newContact];
    await storageSet({
      [STORAGE_KEYS.CONTACTS]: state.contacts
    });
    ui.contactName.value = "";
    ui.contactKeyInput.value = "";
    renderRecipients();
    renderContacts();
    setStatus(ui.contactsStatus, "Contact imported.", "success");
  } catch (err) {
    setStatus(
      ui.contactsStatus,
      normalizeError(err),
      "error"
    );
  }
}

async function onCopyPublicKey() {
  setStatus(ui.contactsStatus, "");
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  if (!state.publicKeyArmored) {
    await refreshPublicKeyDisplay();
  }
  if (!state.publicKeyArmored) {
    setStatus(
      ui.contactsStatus,
      "No public key available. Import or generate a private key first.",
      "error"
    );
    return;
  }
  await copyToClipboard(
    state.publicKeyArmored,
    ui.contactsStatus,
    "This is your PUBLIC key. It is safe to share."
  );
}

async function onCopyAgeRecipient() {
  setStatus(ui.contactsStatus, "");
  if (!ensureAge(ui.contactsStatus)) {
    return;
  }
  if (!state.ageRecipient) {
    await refreshAgeRecipientDisplay(true);
  }
  if (!state.ageRecipient) {
    setStatus(
      ui.contactsStatus,
      "No age recipient available. Import a secret key first.",
      "error"
    );
    return;
  }
  await copyToClipboard(
    state.ageRecipient,
    ui.contactsStatus,
    "This is your age recipient. It is safe to share."
  );
}

async function onExportPrivateKey() {
  setStatus(ui.contactsStatus, "");
  if (!state.privateKeyArmored) {
    setStatus(ui.contactsStatus, "No private key to copy.", "error");
    return;
  }
  const ok = window.confirm(
    "Private keys are secret. Never share them. Copy private key to clipboard?"
  );
  if (!ok) {
    return;
  }
  await copyToClipboard(
    state.privateKeyArmored,
    ui.contactsStatus,
    "PRIVATE key copied. Do NOT share this with anyone."
  );
}

async function onExportAgePrivateKey() {
  setStatus(ui.contactsStatus, "");
  if (!state.agePrivateKey) {
    setStatus(ui.contactsStatus, "No age secret key to copy.", "error");
    return;
  }
  const ok = window.confirm(
    "Age secret keys are secret. Never share them. Copy secret key to clipboard?"
  );
  if (!ok) {
    return;
  }
  await copyToClipboard(
    state.agePrivateKey,
    ui.contactsStatus,
    "Age secret key copied. Do NOT share this with anyone."
  );
}

async function onGenerateKeypair() {
  setStatus(ui.contactsStatus, "");
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  const name = ui.genName.value.trim();
  const email = ui.genEmail.value.trim();
  const passphrase = ui.genPassphrase.value;
  if (!name && !email) {
    setStatus(ui.contactsStatus, "Enter a name or email for the key.", "error");
    return;
  }
  if (passphrase) {
    const ok = window.confirm(
      "If this key has a passphrase, you will need to enter it every time you decrypt a message (unless you choose to remember it while the popup stays open). It is somewhat more secure. Continue?"
    );
    if (!ok) {
      return;
    }
  } else {
    const ok = window.confirm(
      "Generate without a passphrase? Anyone with your private key could decrypt your messages."
    );
    if (!ok) {
      return;
    }
  }
  ui.generateKeypair.disabled = true;
  ui.generateKeypair.textContent = "Generating...";
  try {
    const result = await window.openpgp.generateKey({
      type: "rsa",
      rsaBits: 2048,
      userIDs: [{ name: name || "Manifold User", email }],
      passphrase: passphrase || undefined,
      format: "armored"
    });
    const privateKey = coerceArmored(
      result.privateKey || result.privateKeyArmored || result.privateKeyData
    );
    const publicKey = coerceArmored(
      result.publicKey || result.publicKeyArmored || result.publicKeyData
    );
    if (!privateKey || !publicKey) {
      throw new Error("Key generation failed.");
    }
    const key = await window.openpgp.readPrivateKey({ armoredKey: privateKey });
    const fingerprint = key.getFingerprint();
    await storageSet({
      [STORAGE_KEYS.PRIVATE_KEY]: privateKey,
      [STORAGE_KEYS.PRIVATE_FINGERPRINT]: fingerprint
    });
    state.privateKeyArmored = privateKey;
    state.privateKeyFingerprint = fingerprint;
    state.publicKeyArmored = publicKey;
    ui.privateKeyInput.value = "";
    ui.genPassphrase.value = "";
    renderPrivateKeyStatus();
    await refreshPublicKeyDisplay(true);
    setStatus(
      ui.contactsStatus,
      "Keypair generated. Public key is safe to share.",
      "success"
    );
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  } finally {
    ui.generateKeypair.disabled = false;
    ui.generateKeypair.textContent = "Generate Keypair";
  }
}

async function refreshPublicKeyDisplay(forceExisting) {
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  if (!state.privateKeyArmored) {
    ui.publicKeyOutput.value = "";
    state.publicKeyArmored = "";
    return;
  }
  if (state.publicKeyArmored && !forceExisting) {
    ui.publicKeyOutput.value = state.publicKeyArmored;
    return;
  }
  try {
    const privateKey = await window.openpgp.readPrivateKey({
      armoredKey: state.privateKeyArmored
    });
    const publicKey = privateKey.toPublic ? privateKey.toPublic() : null;
    let armored = "";
    if (publicKey && typeof publicKey.armor === "function") {
      armored = publicKey.armor();
    } else if (publicKey && window.openpgp.writeKey) {
      armored = await window.openpgp.writeKey({ key: publicKey });
    }
    state.publicKeyArmored = armored || state.publicKeyArmored;
    ui.publicKeyOutput.value = state.publicKeyArmored || "";
  } catch (err) {
    ui.publicKeyOutput.value = "";
  }
}

async function onImportAgePrivateKey() {
  setStatus(ui.contactsStatus, "");
  if (!ensureAge(ui.contactsStatus)) {
    return;
  }
  const secret = normalizeArmored(ui.agePrivateKeyInput.value);
  if (!secret) {
    setStatus(ui.contactsStatus, "Paste an age secret key to import.", "error");
    return;
  }
  if (!looksLikeAgeSecretKey(secret)) {
    setStatus(
      ui.contactsStatus,
      "That doesn't look like a valid AGE-SECRET-KEY-1... value.",
      "error"
    );
    return;
  }
  try {
    const recipient = await window.age.identityToRecipient(secret);
    await storageSet({
      [STORAGE_KEYS.AGE_PRIVATE_KEY]: secret
    });
    state.agePrivateKey = secret;
    state.ageRecipient = recipient;
    ui.agePrivateKeyInput.value = "";
    renderAgeKeyStatus();
    ui.ageRecipientOutput.value = recipient;
    setStatus(ui.contactsStatus, "Age secret key imported.", "success");
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err, CRYPTO_MODES.AGE), "error");
  }
}

async function refreshAgeRecipientDisplay(forceExisting) {
  if (!ensureAge(ui.contactsStatus)) {
    return;
  }
  if (!state.agePrivateKey) {
    ui.ageRecipientOutput.value = "";
    state.ageRecipient = "";
    return;
  }
  if (state.ageRecipient && !forceExisting) {
    ui.ageRecipientOutput.value = state.ageRecipient;
    return;
  }
  try {
    const recipient = await window.age.identityToRecipient(state.agePrivateKey);
    state.ageRecipient = recipient;
    ui.ageRecipientOutput.value = recipient;
  } catch (err) {
    ui.ageRecipientOutput.value = "";
  }
}

async function onImportContactFile(event) {
  const file = event.target.files[0];
  if (!file) {
    return;
  }
  const text = await file.text();
  ui.contactKeyInput.value = text;
  event.target.value = "";
}

async function onScanPageKeys() {
  setStatus(ui.contactsStatus, "");
  ui.pageKeysResults.textContent = "";
  try {
    const [tab] = await tabsQuery({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      throw new Error("No active tab found.");
    }
    const response = await tabsSendMessage(tab.id, {
      type: "scan-public-keys"
    });
    const keys = normalizePageKeys(response?.keys || []);
    if (!keys.length) {
      ui.pageKeysResults.textContent = "No public keys found on this page.";
      ui.pageKeysResults.classList.add("muted");
      return;
    }
    ui.pageKeysResults.classList.remove("muted");
    renderPageKeyResults(keys);
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

function renderPageKeyResults(keys) {
  ui.pageKeysResults.innerHTML = "";
  keys.forEach(async (entry, index) => {
    const item = document.createElement("div");
    item.className = "page-key-item";
    const label = document.createElement("div");
    label.textContent = `Public key ${index + 1}`;
    const fingerprint = document.createElement("div");
    fingerprint.className = "muted";
    let fingerprintValue = "";
    if (entry.type === CRYPTO_MODES.AGE) {
      fingerprintValue = entry.value;
      fingerprint.textContent = formatAgeRecipient(entry.value);
    } else {
      try {
        if (ensureOpenPgp()) {
          const key = await window.openpgp.readKey({ armoredKey: entry.value });
          fingerprintValue = key.getFingerprint();
          fingerprint.textContent = formatFingerprint(fingerprintValue);
        } else {
          fingerprint.textContent = "PGP library missing.";
        }
      } catch (err) {
        fingerprint.textContent = "Unable to parse fingerprint.";
      }
    }
    const actions = document.createElement("div");
    actions.className = "page-key-actions";
    const importBtn = document.createElement("button");
    importBtn.className = "ghost";
    importBtn.textContent = "Import";
    importBtn.addEventListener("click", async () => {
      const name =
        window.prompt("Name this contact:", "Imported from page") ||
        "Imported from page";
      await saveContactFromPage(entry, name, fingerprintValue);
    });
    actions.appendChild(importBtn);
    item.appendChild(label);
    item.appendChild(fingerprint);
    item.appendChild(actions);
    ui.pageKeysResults.appendChild(item);
  });
}

async function saveContactFromPage(entry, name, fingerprintValue) {
  setStatus(ui.contactsStatus, "");
  try {
    if (entry.type === CRYPTO_MODES.AGE) {
      const recipient = entry.value;
      if (
        state.contacts.some(
          (c) => c.type === CRYPTO_MODES.AGE && c.recipient === recipient
        )
      ) {
        setStatus(ui.contactsStatus, "That public key is already imported.", "error");
        return;
      }
      const newContact = {
        id: crypto.randomUUID(),
        name: name || "Imported from page",
        type: CRYPTO_MODES.AGE,
        recipient
      };
      state.contacts = [...state.contacts, newContact];
      await storageSet({
        [STORAGE_KEYS.CONTACTS]: state.contacts
      });
      renderRecipients();
      renderContacts();
      setStatus(ui.contactsStatus, "Contact imported from page.", "success");
      return;
    }
    if (!ensureOpenPgp(ui.contactsStatus)) {
      return;
    }
    let fingerprint = fingerprintValue;
    if (!fingerprint) {
      const key = await window.openpgp.readKey({ armoredKey: entry.value });
      fingerprint = key.getFingerprint();
    }
    if (state.contacts.some((c) => c.fingerprint === fingerprint)) {
      setStatus(ui.contactsStatus, "That public key is already imported.", "error");
      return;
    }
    const newContact = {
      id: crypto.randomUUID(),
      name: name || "Imported from page",
      type: CRYPTO_MODES.PGP,
      fingerprint,
      armored: entry.value
    };
    state.contacts = [...state.contacts, newContact];
    await storageSet({
      [STORAGE_KEYS.CONTACTS]: state.contacts
    });
    renderRecipients();
    renderContacts();
    setStatus(ui.contactsStatus, "Contact imported from page.", "success");
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

async function onExportContacts() {
  if (!state.contacts.length) {
    setStatus(ui.contactsStatus, "No contacts to export.", "error");
    return;
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    contacts: state.contacts
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "manifold-contacts.json";
  link.click();
  URL.revokeObjectURL(url);
  setStatus(ui.contactsStatus, "Contacts exported.", "success");
}

function onRememberPassphraseChange(event) {
  state.prefs.rememberPassphrase = event.target.checked;
  if (!state.prefs.rememberPassphrase) {
    state.cachedPassphrase = null;
  }
  savePrefs();
}

async function onInlineInjectChange(event) {
  state.prefs.inlineInject = event.target.checked;
  await savePrefs();
  try {
    const tabs = await tabsQuery({ active: true, currentWindow: true });
    const activeTab = tabs[0];
    if (activeTab && activeTab.id) {
      await tabsSendMessage(activeTab.id, {
        type: "set-inline-injection",
        enabled: state.prefs.inlineInject
      });
    }
  } catch (err) {
    // Ignore if no active tab/content script.
  }
}

async function onEditContact(contactId) {
  const contact = state.contacts.find((item) => item.id === contactId);
  if (!contact) {
    return;
  }
  const name = window.prompt("Edit contact name:", contact.name || "");
  if (name === null) {
    return;
  }
  contact.name = name.trim() || "Unnamed contact";
  await storageSet({
    [STORAGE_KEYS.CONTACTS]: state.contacts
  });
  renderRecipients();
  renderContacts();
  setStatus(ui.contactsStatus, "Contact updated.", "success");
}

async function onDeleteContact(contactId) {
  const contact = state.contacts.find((item) => item.id === contactId);
  if (!contact) {
    return;
  }
  const ok = window.confirm(`Delete contact "${contact.name}"?`);
  if (!ok) {
    return;
  }
  state.contacts = state.contacts.filter((item) => item.id !== contactId);
  await storageSet({
    [STORAGE_KEYS.CONTACTS]: state.contacts
  });
  renderRecipients();
  renderContacts();
  setStatus(ui.contactsStatus, "Contact deleted.", "success");
}

function getSelectedRecipients() {
  const selected = new Set(
    Array.from(ui.recipientList.querySelectorAll("input[type='checkbox']"))
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value)
  );
  return state.contacts.filter((contact) => selected.has(contact.id));
}

async function getDecryptedPrivateKey() {
  if (!state.privateKeyArmored) {
    throw new Error("No private key imported.");
  }
  const privateKey = await window.openpgp.readPrivateKey({
    armoredKey: state.privateKeyArmored
  });
  if (privateKey.isDecrypted && privateKey.isDecrypted()) {
    return privateKey;
  }
  const passphrase = await requestPassphrase();
  return window.openpgp.decryptKey({ privateKey, passphrase });
}

async function getAgePrivateKey() {
  if (!state.agePrivateKey) {
    throw new Error("No age secret key imported.");
  }
  return state.agePrivateKey.trim();
}

async function requestPassphrase() {
  if (state.prefs.rememberPassphrase && state.cachedPassphrase) {
    return state.cachedPassphrase;
  }
  const passphrase = window.prompt("Enter your private key passphrase:");
  if (passphrase === null || passphrase === "") {
    throw new Error("Passphrase required.");
  }
  if (state.prefs.rememberPassphrase) {
    state.cachedPassphrase = passphrase;
  }
  return passphrase;
}

function formatFingerprint(fingerprint) {
  if (!fingerprint) {
    return "";
  }
  return fingerprint.match(/.{1,4}/g).join(" ");
}

function formatAgeRecipient(recipient) {
  if (!recipient) {
    return "";
  }
  if (recipient.length <= 16) {
    return recipient;
  }
  return `${recipient.slice(0, 8)}...${recipient.slice(-6)}`;
}

function formatContactMeta(contact) {
  if (contact.type === CRYPTO_MODES.AGE) {
    return formatAgeRecipient(contact.recipient);
  }
  return formatFingerprint(contact.fingerprint);
}

function extractArmoredMessage(text) {
  const match = text.match(MESSAGE_REGEX);
  if (match) {
    return normalizeArmored(match[0]);
  }
  return normalizeArmored(text);
}

function extractAgeMessage(text) {
  const match = text.match(AGE_MESSAGE_REGEX);
  if (match) {
    return normalizeArmored(match[0]);
  }
  return normalizeArmored(text);
}

function normalizeArmored(text) {
  if (!text) {
    return "";
  }
  const normalized = String(text)
    .replace(/\u00a0/g, " ")
    .replace(/\u200b/g, "")
    .replace(/\r/g, "");
  const withoutFences = stripCodeFences(normalized);
  const lines = withoutFences
    .split("\n")
    .map((line) => stripMarkdownPrefixes(line).trim());
  const cleaned = isLikelyAgePayload(withoutFences)
    ? lines.filter((line) => line !== "")
    : lines;
  return cleaned.join("\n").trim();
}

function stripCodeFences(text) {
  return text
    .split("\n")
    .filter((line) => !line.trim().startsWith("```"))
    .join("\n");
}

function stripMarkdownPrefixes(line) {
  let current = line;
  let changed = true;
  while (changed) {
    changed = false;
    const dequoted = current.replace(/^\s*> ?/, "");
    if (dequoted !== current) {
      current = dequoted;
      changed = true;
    }
    const delisted = current.replace(/^\s*(?:[-*•]|\d+\.)\s+/, "");
    if (delisted !== current) {
      current = delisted;
      changed = true;
    }
  }
  return current;
}

function isLikelyAgePayload(text) {
  return (
    /BEGIN AGE ENCRYPTED FILE/.test(text) ||
    /AGE-SECRET-KEY-1/i.test(text) ||
    /age1[0-9a-z]{10,}/i.test(text)
  );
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

function ensureOpenPgp(statusEl) {
  if (!window.openpgp || window.openpgp._missing) {
    setStatus(
      statusEl,
      "OpenPGP library missing. Replace lib/openpgp.min.js.",
      "error"
    );
    return false;
  }
  return true;
}

function ensureAge(statusEl) {
  if (!window.age) {
    setStatus(
      statusEl,
      "age library missing. Replace lib/age-0.3.0.min.js.",
      "error"
    );
    return false;
  }
  return true;
}

function normalizeError(err, mode = CRYPTO_MODES.PGP) {
  if (!err) {
    return "Unknown error.";
  }
  const message = err.message || String(err);
  if (mode === CRYPTO_MODES.AGE) {
    if (message.includes("No age secret key imported")) {
      return "No age secret key imported.";
    }
    if (message.toLowerCase().includes("identity")) {
      return "Message not addressed to your age key.";
    }
    if (message.toLowerCase().includes("armor")) {
      return "Malformed age armored text.";
    }
    if (message.toLowerCase().includes("invalid")) {
      return "Malformed age message.";
    }
    return message;
  }
  if (message.includes("No private key imported")) {
    return "No private key imported.";
  }
  if (message.toLowerCase().includes("passphrase")) {
    return "Incorrect passphrase.";
  }
  if (message.toLowerCase().includes("decrypt")) {
    return "Unable to decrypt message. Check that it is for your key.";
  }
  if (message.toLowerCase().includes("armor")) {
    return "Malformed armored text.";
  }
  return message;
}

function looksLikePrivateKey(text) {
  const upper = text.toUpperCase();
  return (
    upper.includes("BEGIN PGP PRIVATE KEY BLOCK") ||
    upper.includes("BEGIN PGP SECRET KEY BLOCK")
  );
}

function looksLikeAgeSecretKey(text) {
  return /AGE-SECRET-KEY-1[0-9A-Z]+/i.test(text);
}

function extractAgeRecipient(text) {
  const match = text.match(AGE_RECIPIENT_REGEX);
  if (!match) {
    return "";
  }
  return match[0];
}

function setStatus(element, text, type) {
  if (!element) {
    return;
  }
  element.textContent = text || "";
  element.classList.remove("error", "success");
  if (type) {
    element.classList.add(type);
  }
}

async function copyToClipboard(text, statusEl, customMessage) {
  if (!text) {
    setStatus(statusEl, "Nothing to copy.", "error");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(statusEl, customMessage || "Copied to clipboard.", "success");
  } catch (err) {
    setStatus(statusEl, "Clipboard copy failed.", "error");
  }
}

function detectMessageMode(text) {
  if (AGE_MESSAGE_REGEX.test(text)) {
    return CRYPTO_MODES.AGE;
  }
  if (MESSAGE_REGEX.test(text)) {
    return CRYPTO_MODES.PGP;
  }
  return CRYPTO_MODES.PGP;
}

function normalizeContacts(rawContacts) {
  let changed = false;
  const contacts = (rawContacts || [])
    .map((contact) => {
      if (!contact) {
        changed = true;
        return null;
      }
      if (!contact.type) {
        changed = true;
        return { ...contact, type: CRYPTO_MODES.PGP };
      }
      return contact;
    })
    .filter(Boolean);
  return { contacts, changed };
}

function normalizePageKeys(keys) {
  return (keys || [])
    .map((entry) => {
      if (!entry) {
        return null;
      }
      if (typeof entry === "string") {
        return { type: CRYPTO_MODES.PGP, value: entry };
      }
      if (entry.type && entry.value) {
        return entry;
      }
      return null;
    })
    .filter(Boolean);
}

function updateSignAvailability() {
  if (!ui.signMessage) {
    return;
  }
  const selected = getSelectedRecipients();
  const hasAge = selected.some((contact) => contact.type === CRYPTO_MODES.AGE);
  ui.signMessage.disabled = hasAge;
  if (hasAge) {
    ui.signMessage.checked = false;
    ui.signNote?.classList.remove("hidden");
  } else {
    ui.signNote?.classList.add("hidden");
  }
}
