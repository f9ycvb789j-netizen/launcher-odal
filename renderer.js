const $ = (id) => document.getElementById(id);

const btnJoin = $('btn-join');
const userInfo = $('user-info');
const usernameDisplay = $('username-display');
const rememberMe = $('remember-me');
const progressZone = $('progress-zone');
const progressBar = $('progress-bar');
const progressStep = $('progress-step');
const progressPercent = $('progress-percent');
const statusText = $('status-text');
const authZone = $('auth-zone');
const settingsOverlay = $('settings-overlay');
const ramSlider = $('ram-slider');
const ramValue = $('ram-value');
const ramHint = $('ram-hint');
const updateGate = $('update-gate');
const updateGateTitle = $('update-gate-title');
const updateGateMessage = $('update-gate-message');
const updateGateProgress = $('update-gate-progress-bar');
const updateGatePercent = $('update-gate-percent');
const updateGateVersion = $('update-gate-version');
const updateGateRetry = $('update-gate-retry');
const updateGateClose = $('update-gate-close');

const SITE_URL = 'https://odalmc.fr';
// Réseaux d'Odal : à remplacer par les adresses des comptes dès qu'elles existent.
const SOCIAL_X_URL = 'https://x.com';
const SOCIAL_INSTAGRAM_URL = 'https://www.instagram.com';
const RAM_RECOMMENDED = 6;
const STEP_TOTAL = 4;

let isLoggedIn = false;
let currentGrade = '';
let currentTitle = '';
let currentView = 'login'; // 'login' | 'register'
let showAddAccountForm = true;
let gameRunning = false;
let siteApi = 'odalmc.fr';
let savedAccounts = [];
let skinViewer = null;
let systemMemoryGB = 16;

// ---------------------------------------------------------------- Skin 3D

function initSkinViewer() {
  const canvas = $('skin-viewer-3d');
  skinViewer = new skinview3d.SkinViewer({ canvas, width: 170, height: 260 });
  skinViewer.autoRotate = true;
  skinViewer.autoRotateSpeed = 0.6;
  skinViewer.zoom = 0.9;
  skinViewer.controls.enableZoom = false;
}

function refreshSkinEverywhere(username) {
  if (!username) return;
  const stamp = Date.now();
  if (skinViewer) {
    skinViewer.loadSkin(`https://${siteApi}/api/skin_full.php?user=${encodeURIComponent(username)}&t=${stamp}`).catch(() => {});
  }
  $('settings-skin').src = `https://${siteApi}/api/skin_head.php?user=${encodeURIComponent(username)}&size=128&t=${stamp}`;
}

// ---------------------------------------------------------------- Statut et progression

function setStatus(msg, kind) {
  statusText.textContent = msg || '';
  statusText.className = kind || '';
}
function setProgress(val) {
  const p = Math.max(0, Math.min(100, Number(val) || 0));
  progressBar.style.width = p + '%';
  progressPercent.textContent = p > 0 && p < 100 ? `${p} %` : '';
  progressZone.classList.toggle('active', p > 0 && p < 100);
}
function setStep(step, label) {
  if (!step) { progressStep.textContent = ''; return; }
  progressStep.textContent = `Étape ${step} / ${STEP_TOTAL} · ${label}`;
}
function resetProgress() {
  setProgress(0);
  setStep(0);
}

// ---------------------------------------------------------------- Erreurs de formulaire

function showFormError(view, message, fieldIds, info) {
  const box = $(view === 'register' ? 'register-error' : 'login-error');
  box.textContent = message || '';
  box.classList.toggle('visible', !!message);
  box.classList.toggle('info', !!info);   // doré = consigne (compte créé, e-mail à confirmer), pas une erreur
  document.querySelectorAll('.login-input').forEach((i) => i.classList.remove('invalid'));
  (fieldIds || []).forEach((id) => { const el = $(id); if (el) el.classList.add('invalid'); });
  if (fieldIds && fieldIds.length) { const first = $(fieldIds[0]); if (first) first.focus(); }
}
function clearFormErrors() {
  showFormError('login', '');
  showFormError('register', '');
}
// Les règles du mot de passe, cochées en direct : les mêmes que api/register.php du site.
const REGLES_MDP = [
  ['reg-rule-len', (p) => p.length >= 8],
  ['reg-rule-upper', (p) => /[A-Z]/.test(p)],
  ['reg-rule-digit', (p) => /[0-9]/.test(p)],
  ['reg-rule-special', (p) => /[^A-Za-z0-9]/.test(p)],
];
function mdpValide(p) { return REGLES_MDP.every(([, ok]) => ok(p)); }
function majReglesMdp() {
  const p = $('reg-password').value;
  REGLES_MDP.forEach(([id, ok]) => { const el = $(id); if (el) el.classList.toggle('ok', ok(p)); });
}
$('reg-password').addEventListener('input', majReglesMdp);
document.querySelectorAll('.login-input').forEach((input) => {
  input.addEventListener('input', () => input.classList.remove('invalid'));
});

// ---------------------------------------------------------------- Comptes

function onLoginSuccess(username, grade, badge, titre) {
  usernameDisplay.textContent = username;
  // Un vrai grade (LuckPerms : VIP, Modo, Fondateur...) s'affiche seul, en or. Sans grade, le
  // titre de progression (Pirate, Explorateur...) s'affiche comme « Titre », pas comme un grade.
  if (badge === undefined && titre === undefined) { badge = grade || null; titre = null; }
  // Les deux lignes : le grade (s'il existe) puis le titre, toujours.
  currentGrade = badge || '';
  currentTitle = titre ? `Titre · ${titre}` : '';
  $('grade-display').textContent = currentGrade;
  $('grade-display').classList.toggle('hidden', !currentGrade);
  $('title-display').textContent = currentTitle;
  $('title-display').classList.toggle('hidden', !currentTitle);
  refreshSkinEverywhere(username);
  isLoggedIn = true;
  showAddAccountForm = false;
  btnJoin.disabled = false;
  clearFormErrors();
  refreshAccountsUI();
  updateAuthView();
}

function closeAccountDropdown() {
  $('account-dropdown-menu').classList.add('hidden');
  $('account-dropdown-trigger').classList.remove('open');
}

function updateAccountDropdownLabel() {
  $('account-dropdown-label').textContent = (isLoggedIn && usernameDisplay.textContent) ? usernameDisplay.textContent : 'Choisir un compte';
}

function renderAccountList(containerId) {
  const el = $(containerId);
  if (!el) return;
  if (!savedAccounts.length) {
    el.innerHTML = containerId === 'settings-account-list' ? '<p class="settings-desc">Aucun compte enregistré.</p>' : '';
    return;
  }
  el.innerHTML = savedAccounts.map((a) => `
    <div class="account-row${isLoggedIn && a.username === usernameDisplay.textContent ? ' active' : ''}" role="button" tabindex="0" data-username="${escapeHtml(a.username)}">
      <img class="account-row-avatar" src="https://${siteApi}/api/skin_head.php?user=${encodeURIComponent(a.username)}&size=32&t=${Date.now()}" alt="">
      <span class="account-row-name">${escapeHtml(a.username)}</span>
      <button class="account-row-remove" data-username="${escapeHtml(a.username)}" title="Oublier ce compte sur cet ordinateur">✕</button>
    </div>
  `).join('');
  el.querySelectorAll('.account-row').forEach((row) => {
    const go = () => loginWithAccount(row.dataset.username);
    row.addEventListener('click', (e) => { if (!e.target.closest('.account-row-remove')) go(); });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
    });
  });
  el.querySelectorAll('.account-row-remove').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const name = btn.dataset.username;
      if (!window.confirm(`Oublier le compte ${name} sur cet ordinateur ?\nIl faudra retaper le mot de passe pour le réutiliser.`)) return;
      await window.launcher.removeAccount(name);
      if (isLoggedIn && usernameDisplay.textContent === name) {
        isLoggedIn = false;
        usernameDisplay.textContent = '';
        showAddAccountForm = true;
      }
      await refreshAccountsUI();
    });
  });
}

async function refreshAccountsUI() {
  savedAccounts = await window.launcher.getAccounts();
  renderAccountList('account-picker-list');
  renderAccountList('settings-account-list');
  updateAccountDropdownLabel();
  updateAuthView();
}

let accountSwitchBusy = false;

async function loginWithAccount(username) {
  if (accountSwitchBusy || gameRunning) return;
  accountSwitchBusy = true;
  closeAccountDropdown();
  btnJoin.disabled = true;
  setStatus(`Connexion de ${username}…`);
  try {
    const result = await window.launcher.loginWithSavedAccount(username);
    if (!result.success) {
      setStatus(result.error || 'Erreur de connexion', 'error');
      return;
    }
    onLoginSuccess(result.username, result.grade, result.badge, result.titre);
    setStatus('');
  } finally {
    btnJoin.disabled = gameRunning;
    accountSwitchBusy = false;
  }
}

function updateAuthView() {
  const hasAccounts = savedAccounts.length > 0;
  const showForm = !isLoggedIn || showAddAccountForm;
  const showLogin = showForm && currentView === 'login';
  const showRegister = showForm && currentView === 'register';

  $('account-picker').classList.toggle('hidden', !hasAccounts);
  $('btn-show-manual').classList.toggle('hidden', !hasAccounts || showForm);
  document.querySelector('#btn-show-manual button').textContent = isLoggedIn ? '+ Ajouter un compte' : '+ Utiliser un autre compte';

  authZone.style.display = showForm ? 'flex' : 'none';
  $('login-view').classList.toggle('hidden', !showLogin);
  $('register-view').classList.toggle('hidden', !showRegister);

  userInfo.style.display = (isLoggedIn && !showAddAccountForm) ? 'flex' : 'none';

  if (gameRunning) {
    btnJoin.textContent = 'Jeu en cours…';
  } else if (showRegister) {
    btnJoin.textContent = 'Créer mon compte';
  } else if (showLogin) {
    btnJoin.textContent = 'Se connecter et jouer';
  } else {
    btnJoin.textContent = 'Rejoindre Odal';
  }
  btnJoin.classList.toggle('running', gameRunning);
}

function openAddAccountForm() {
  closeAccountDropdown();
  showAddAccountForm = true;
  currentView = 'login';
  closeSettings();
  updateAuthView();
  $('input-username').focus();
}
window.openAddAccountForm = openAddAccountForm;

function switchAuth(view) {
  currentView = view;
  showAddAccountForm = true;
  clearFormErrors();
  setStatus('');
  updateAuthView();
  $(view === 'register' ? 'reg-username' : 'input-username').focus();
}
window.switchAuth = switchAuth;

const accountDropdownTrigger = $('account-dropdown-trigger');
const accountDropdownMenu = $('account-dropdown-menu');
accountDropdownTrigger.addEventListener('click', () => {
  const isOpen = !accountDropdownMenu.classList.contains('hidden');
  accountDropdownMenu.classList.toggle('hidden', isOpen);
  accountDropdownTrigger.classList.toggle('open', !isOpen);
  if (!isOpen) { const first = accountDropdownMenu.querySelector('.account-row'); if (first) first.focus(); }
});
document.addEventListener('click', (e) => {
  if (!$('account-picker').contains(e.target)) closeAccountDropdown();
});

// ---------------------------------------------------------------- Paramètres

function openSettings(tab) {
  settingsOverlay.classList.remove('hidden');
  document.querySelectorAll('.settings-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.settings-tab-content').forEach((c) => c.classList.toggle('hidden', c.id !== `tab-${tab}`));
  if (tab === 'account') {
    const name = usernameDisplay.textContent;
    $('settings-username').textContent = name || 'Non connecté';
    $('settings-grade').textContent = name ? currentGrade : '';
    $('settings-grade').classList.toggle('hidden', !name || !currentGrade);
    $('settings-title').textContent = name ? currentTitle : '';
    $('settings-title').classList.toggle('hidden', !name || !currentTitle);
    $('btn-change-skin').disabled = !name;
    $('btn-site-profile').disabled = !name;
    $('skin-upload-status').textContent = name ? '' : 'Connecte-toi pour gérer ton skin.';
    $('skin-upload-status').className = 'settings-feedback';
    if (name) refreshSkinEverywhere(name); else $('settings-skin').removeAttribute('src');
  }
  const active = document.querySelector('.settings-tab.active');
  if (active) active.focus();
}
function closeSettings() { settingsOverlay.classList.add('hidden'); }

document.querySelectorAll('.settings-tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => openSettings(tabBtn.dataset.tab));
});
$('btn-settings').addEventListener('click', () => openSettings('game'));
$('skin-viewer-3d').addEventListener('dblclick', () => openSettings('account'));
$('settings-close').addEventListener('click', closeSettings);
settingsOverlay.addEventListener('click', (e) => { if (e.target === settingsOverlay) closeSettings(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!settingsOverlay.classList.contains('hidden')) closeSettings();
    closeAccountDropdown();
  }
});

document.querySelectorAll('[data-folder]').forEach((btn) => {
  btn.addEventListener('click', () => window.launcher.openGameFolder(btn.dataset.folder));
});
$('btn-open-logs').addEventListener('click', () => window.launcher.openGameFolder('logs'));
$('btn-add-account').addEventListener('click', openAddAccountForm);
$('btn-site-profile').addEventListener('click', () => window.launcher.openUrl(`${SITE_URL}/?page=profil`));

async function changeSkin(feedbackEl) {
  const filePath = await window.launcher.pickSkinFile();
  if (!filePath) return;
  feedbackEl.className = 'settings-feedback';
  feedbackEl.textContent = 'Envoi en cours…';
  const result = await window.launcher.uploadSkin(filePath);
  if (result.success) {
    feedbackEl.className = 'settings-feedback ok';
    feedbackEl.textContent = 'Skin mis à jour. Il apparaît en jeu à ta prochaine connexion.';
    refreshSkinEverywhere(usernameDisplay.textContent);
  } else {
    feedbackEl.className = 'settings-feedback error';
    feedbackEl.textContent = result.error || "Erreur lors de l'envoi du skin";
  }
}
$('btn-change-skin').addEventListener('click', () => changeSkin($('skin-upload-status')));
$('btn-card-skin').addEventListener('click', () => changeSkin($('skin-card-status')));

// Mémoire : repères visibles, plafond à la RAM de la machine moins 2 Go pour le système.
function updateRamHint() {
  const v = Number(ramSlider.value);
  ramValue.textContent = v;
  const max = Number(ramSlider.max);
  let text = '';
  let cls = 'ram-hint';
  if (v < 4) { text = 'Trop peu pour le pack Odal : risque de saccades.'; cls += ' warn'; }
  else if (v >= max && max > RAM_RECOMMENDED) { text = 'Le maximum : ne laisse que 2 Go au reste du système.'; cls += ' danger'; }
  else if (v > RAM_RECOMMENDED + 2) { text = 'Plus que nécessaire, inutile au-delà de 8 Go.'; cls += ' warn'; }
  else if (v === RAM_RECOMMENDED) { text = 'Valeur recommandée.'; }
  else { text = 'Correct.'; }
  ramHint.textContent = text;
  ramHint.className = cls;
}
ramSlider.addEventListener('input', updateRamHint);
ramSlider.addEventListener('change', () => {
  window.launcher.saveSettings({ ramGB: Number(ramSlider.value) });
});
document.querySelectorAll('input[name="after-launch"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    window.launcher.saveSettings({ afterLaunch: radio.value, closeOnLaunch: radio.value === 'close' });
  });
});

let repairBusy = false;
$('btn-repair').addEventListener('click', async () => {
  if (repairBusy) return;
  if (gameRunning) { feedback($('repair-status'), 'Ferme le jeu avant de réparer.', 'error'); return; }
  if (!window.confirm('Réinstaller tous les mods du pack Odal ?\nLe jeu ne doit pas être ouvert.')) return;
  repairBusy = true;
  const btn = $('btn-repair');
  btn.disabled = true;
  feedback($('repair-status'), 'Réinstallation en cours…');
  try {
    const result = await window.launcher.repairMods();
    if (result && result.success) feedback($('repair-status'), `Terminé : ${result.count} mods réinstallés. Tu peux relancer le jeu.`, 'ok');
    else feedback($('repair-status'), (result && result.error) || 'La réparation a échoué.', 'error');
  } catch (err) {
    feedback($('repair-status'), cleanError(err), 'error');
  } finally {
    btn.disabled = false;
    repairBusy = false;
    resetProgress();
    setStatus('');
  }
});
function feedback(el, text, kind) {
  el.textContent = text;
  el.className = 'settings-feedback' + (kind ? ' ' + kind : '');
}

// ---------------------------------------------------------------- Lancement

function cleanError(err) {
  const message = String(err && err.message ? err.message : err);
  return message.replace(/^Error invoking remote method '[a-z-]+': Error: /i, '');
}

function setGameRunning(running) {
  gameRunning = running;
  btnJoin.disabled = running;
  updateAuthView();
}

async function lancerJeu() {
  setGameRunning(true);
  setStatus('Préparation…');
  try {
    const result = await window.launcher.launch();
    if (result && result.success === false) {
      setStatus(result.error || 'Le lancement a échoué', 'error');
      setGameRunning(false);
      resetProgress();
    }
  } catch (err) {
    setStatus(cleanError(err), 'error');
    setGameRunning(false);
    resetProgress();
  }
}

btnJoin.addEventListener('click', async () => {
  if (gameRunning) return;
  if (isLoggedIn && !showAddAccountForm) {
    await lancerJeu();
    return;
  }

  if (currentView === 'register') {
    const mc_username = $('reg-username').value.trim();
    const email = $('reg-email').value.trim();
    const password = $('reg-password').value;
    const confirm = $('reg-confirm').value;

    if (!mc_username || !email || !password || !confirm) {
      const missing = ['reg-username', 'reg-email', 'reg-password', 'reg-confirm'].filter((id) => !$(id).value.trim());
      showFormError('register', 'Remplis tous les champs.', missing); return;
    }
    if (!/^[A-Za-z0-9_]{3,16}$/.test(mc_username)) { showFormError('register', 'Le pseudo fait 3 à 16 caractères : lettres, chiffres et _ seulement.', ['reg-username']); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showFormError('register', "Cette adresse e-mail n'a pas l'air valide.", ['reg-email']); return; }
    if (!mdpValide(password)) { showFormError('register', 'Mot de passe : 8 caractères minimum, avec une majuscule, un chiffre et un caractère spécial (!@#$…).', ['reg-password']); return; }
    if (password !== confirm) { showFormError('register', 'Les deux mots de passe ne correspondent pas.', ['reg-confirm']); return; }

    clearFormErrors();
    btnJoin.disabled = true;
    setStatus('Création du compte…');
    const result = await window.launcher.registerSite(mc_username, email, password);
    if (!result.success) {
      if (result.created) {
        // Compte créé, e-mail à confirmer avant de jouer : on bascule sur la connexion, pseudo prérempli.
        switchAuth('login');
        $('input-username').value = mc_username;
        showFormError('login', result.error, null, true);
        btnJoin.disabled = false;
        setStatus('');
        return;
      }
      showFormError('register', result.error || "L'inscription a échoué.");
      btnJoin.disabled = false;
      setStatus('');
      return;
    }
    await window.launcher.saveCredentials(mc_username, password);
    onLoginSuccess(result.username, result.grade, result.badge, result.titre);
  } else {
    const username = $('input-username').value.trim();
    const password = $('input-password').value;
    if (!username || !password) {
      showFormError('login', 'Entre ton pseudo et ton mot de passe.', [!username ? 'input-username' : 'input-password']); return;
    }
    clearFormErrors();
    btnJoin.disabled = true;
    setStatus('Connexion…');
    const result = await window.launcher.loginSite(username, password);
    if (!result.success) {
      showFormError('login', result.error || 'Pseudo ou mot de passe incorrect.', ['input-password']);
      btnJoin.disabled = false;
      setStatus('');
      return;
    }
    if (rememberMe.checked) await window.launcher.saveCredentials(username, password);
    onLoginSuccess(result.username, result.grade, result.badge, result.titre);
  }

  await lancerJeu();
});

// Entrée clavier dans les formulaires
const enterChain = [['input-username', 'input-password'], ['input-password', null], ['reg-username', 'reg-email'], ['reg-email', 'reg-password'], ['reg-password', 'reg-confirm'], ['reg-confirm', null]];
enterChain.forEach(([from, to]) => {
  $(from).addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (to) $(to).focus(); else btnJoin.click();
  });
});

document.querySelectorAll('.toggle-pw').forEach((btn) => {
  const EYE_OPEN = btn.innerHTML;
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.4 18.4 0 0 1 5.06-5.94M9.9 4.24A10.4 10.4 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.target);
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    btn.classList.toggle('active', isHidden);
    btn.innerHTML = isHidden ? EYE_OFF : EYE_OPEN;
  });
});

$('btn-forgot').addEventListener('click', () => window.launcher.openUrl(`${SITE_URL}/?page=login&view=forgot`));

// ---------------------------------------------------------------- Fenêtre et liens

$('btn-min').addEventListener('click', () => window.launcher.minimize());
$('btn-close').addEventListener('click', () => window.launcher.close());
$('btn-social-site').addEventListener('click', () => window.launcher.openUrl(SITE_URL));
$('btn-social-x').addEventListener('click', () => window.launcher.openUrl(SOCIAL_X_URL));
$('btn-social-instagram').addEventListener('click', () => window.launcher.openUrl(SOCIAL_INSTAGRAM_URL));
$('btn-social-discord').addEventListener('click', () => window.launcher.openUrl(`${SITE_URL}/?page=discord`));
$('btn-all-news').addEventListener('click', () => window.launcher.openUrl(`${SITE_URL}/?page=actualites`));

// ---------------------------------------------------------------- Actualités et serveur

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}

async function loadNews() {
  const newsList = $('news-list');
  const news = await window.launcher.getNews();
  if (!news.length) {
    newsList.innerHTML = '<div class="news-empty">Aucune actualité pour le moment</div>';
    return;
  }
  newsList.innerHTML = news.map((n) => `
    <button class="news-card" type="button" data-id="${escapeHtml(n.id || '')}" title="Lire sur le site">
      <div class="news-date">${escapeHtml(n.date)}</div>
      <div class="news-title">${escapeHtml(n.title)}</div>
      <div class="news-excerpt">${escapeHtml(n.excerpt)}</div>
    </button>
  `).join('');
  newsList.querySelectorAll('.news-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.id;
      window.launcher.openUrl(id ? `${SITE_URL}/?page=article&id=${encodeURIComponent(id)}` : `${SITE_URL}/?page=actualites`);
    });
  });
}

async function refreshServerStatus() {
  const dot = $('online-dot');
  const text = $('online-text');
  const list = $('online-players');
  const empty = $('online-empty');
  const status = await window.launcher.getServerStatus();
  if (!status.online) {
    dot.className = 'offline';
    text.textContent = 'Serveur hors ligne';
    list.innerHTML = '';
    empty.textContent = 'Le serveur redémarre peut-être, réessaie dans une minute.';
    empty.classList.remove('hidden');
    return;
  }
  dot.className = 'online';
  const n = Number(status.players) || 0;
  text.textContent = n === 0 ? 'Serveur en ligne · personne pour le moment' : `${n} ${n > 1 ? 'joueurs' : 'joueur'} en ligne sur ${status.max}`;
  const names = Array.isArray(status.names) ? status.names.filter(Boolean) : [];
  const shown = names.slice(0, 12);
  list.innerHTML = shown.map((name) => `
    <span class="player-chip" title="${escapeHtml(name)}"><img src="https://${siteApi}/api/skin_head.php?user=${encodeURIComponent(name)}&size=18" alt="">${escapeHtml(name)}</span>
  `).join('') + (names.length > shown.length ? `<span class="player-chip more">+${names.length - shown.length}</span>` : '');
  if (n > 0 && !names.length) {
    empty.textContent = 'Liste des joueurs indisponible.';
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
  }
}

// ---------------------------------------------------------------- Événements du processus principal

window.launcher.on('update-status', ({ status, version, progress, message }) => {
  updateGate.classList.remove('hidden');
  updateGateRetry.classList.remove('visible');
  updateGateClose.classList.remove('visible');
  updateGateRetry.disabled = false;

  if (status === 'checking') {
    updateGateTitle.textContent = 'Vérification';
    updateGateMessage.textContent = 'Recherche de la dernière version du launcher Odal…';
    updateGateProgress.style.width = '7%';
    updateGatePercent.textContent = 'CONNEXION…';
    updateGateVersion.textContent = 'ODAL LAUNCHER';
  } else if (status === 'downloading') {
    updateGateTitle.textContent = 'Mise à jour';
    updateGateMessage.textContent = `Téléchargement de la version ${version}. Le launcher sera disponible une fois terminé.`;
    updateGateProgress.style.width = '10%';
    updateGatePercent.textContent = '0%';
    updateGateVersion.textContent = `VERSION ${version}`;
  } else if (status === 'progress') {
    const percent = Math.max(0, Math.min(100, Number(progress) || 0));
    updateGateProgress.style.width = `${percent}%`;
    updateGatePercent.textContent = `${percent}%`;
  } else if (status === 'up-to-date') {
    updateGateTitle.textContent = 'Launcher à jour';
    updateGateMessage.textContent = 'Tout est prêt. Ouverture du launcher…';
    updateGateProgress.style.width = '100%';
    updateGatePercent.textContent = '100%';
    updateGateVersion.textContent = `VERSION ${version}`;
    setTimeout(() => updateGate.classList.add('hidden'), 550);
  } else if (status === 'mac-ready') {
    updateGateTitle.textContent = 'Installation requise';
    updateGateMessage.textContent = 'Le fichier DMG est ouvert. Glisse Odal Launcher dans Applications, puis relance le launcher.';
    updateGateProgress.style.width = '100%';
    updateGatePercent.textContent = 'TÉLÉCHARGÉ';
    updateGateClose.classList.add('visible');
  } else if (status === 'error') {
    updateGateTitle.textContent = 'Connexion impossible';
    updateGateMessage.textContent = message || 'Impossible de vérifier la mise à jour.';
    updateGateProgress.style.width = '0%';
    updateGatePercent.textContent = 'RÉESSAYE POUR CONTINUER';
    updateGateRetry.classList.add('visible');
    updateGateClose.classList.add('visible');
  }
});
updateGateRetry.addEventListener('click', async () => {
  updateGateRetry.disabled = true;
  await window.launcher.retryUpdate();
});
updateGateClose.addEventListener('click', () => window.launcher.close());

window.launcher.on('progress', (val) => setProgress(val));
window.launcher.on('status', (msg) => setStatus(msg));
window.launcher.on('step', ({ step, label }) => setStep(step, label));
window.launcher.on('game-started', () => {
  setProgress(100);
  setStep(0);
  setStatus('Jeu lancé. Bonne partie !', 'ok');
});
window.launcher.on('game-closed', () => {
  setGameRunning(false);
  setStatus('');
  resetProgress();
});

// ---------------------------------------------------------------- Démarrage

(async () => {
  initSkinViewer();
  siteApi = await window.launcher.getSiteApi();
  await refreshAccountsUI();

  showAddAccountForm = savedAccounts.length === 0;
  currentView = 'login';
  updateAuthView();

  const last = await window.launcher.getLastAccount();
  if (last && savedAccounts.some((a) => a.username === last.username)) {
    setStatus(`Connexion automatique de ${last.username}…`);
    const result = await window.launcher.loginWithSavedAccount(last.username);
    if (result.success) {
      onLoginSuccess(result.username, result.grade, result.badge, result.titre);
      setStatus('');
    } else {
      showAddAccountForm = true;
      updateAuthView();
      $('input-username').value = last.username;
      showFormError('login', `Connexion automatique impossible : ${result.error || 'erreur inconnue'}. Retape ton mot de passe.`, ['input-password']);
      setStatus('');
    }
  }

  systemMemoryGB = await window.launcher.getSystemMemoryGB();
  const maxRam = Math.max(4, Math.min(16, Math.floor(systemMemoryGB) - 2));
  ramSlider.max = maxRam;
  $('ram-max-label').textContent = `${maxRam} Go`;
  $('ram-reco-label').textContent = `Recommandé : ${Math.min(RAM_RECOMMENDED, maxRam)} Go`;
  const settings = await window.launcher.getSettings();
  ramSlider.value = Math.max(2, Math.min(settings.ramGB, maxRam));
  updateRamHint();
  const after = settings.afterLaunch || (settings.closeOnLaunch ? 'close' : 'minimize');
  const radio = document.querySelector(`input[name="after-launch"][value="${after}"]`);
  if (radio) radio.checked = true;

  try {
    const v = await window.launcher.getVersion();
    if (v) $('version').textContent = 'v' + v;
  } catch (_) {}
})();

loadNews();
refreshServerStatus();
setInterval(refreshServerStatus, 30000);
