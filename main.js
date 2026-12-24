const { app, BrowserWindow, ipcMain, shell, safeStorage, dialog, net } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const { isNewerVersion } = require('./updater-utils');
const { getPlatformMods } = require('./mod-platform');
const { ensureDistantHorizonsDefault, disableDistantHorizonsAutoUpdate } = require('./distant-horizons-config');
const { ensureShoulderSurfingDefault } = require('./shoulder-surfing-config');
const { ensureCustomSkinLoaderConfig } = require('./custom-skin-loader-config');
const { ensureBundledResourcePacks, ensureBundledEmotes } = require('./resource-packs');

// Sur Windows : remplacer java.exe par javaw.exe (sans fenêtre console)
const cp = require('child_process');
const _spawn = cp.spawn;
cp.spawn = function(cmd, args, opts) {
  if (process.platform === 'win32' && typeof cmd === 'string') {
    const lower = cmd.toLowerCase();
    if (lower.endsWith('java.exe')) {
      const javaw = cmd.slice(0, -8) + 'javaw.exe';
      if (fs.existsSync(javaw)) cmd = javaw;
    } else if (/[/\\]java$/.test(lower)) {
      const javaw = cmd + 'w.exe';
      if (fs.existsSync(javaw)) cmd = javaw;
    }
  }
  return _spawn.call(this, cmd, args, Object.assign({}, opts, {
    windowsHide: process.platform === 'win32'
  }));
};

const { Client, Authenticator } = require('minecraft-launcher-core');
const { execFile } = require('child_process');
const { status: mcStatus } = require('minecraft-server-util');

// Launcher OdalPaper : serveur Paper 1.21.11 + client Fabric (mods d'interface seulement).
// Copie independante du launcher Forge 1.20.1 (launcher-odal-propre), qui reste intouche.
// Fabric plutot que NeoForge : c'est le seul loader ou Distant Horizons accepte Iris
// (shaders + horizon lointain ensemble), et ou Bobby/Litematica existent en 1.21.11.
const SERVER_IP = '7002.mystrator.com';
const SERVER_PORT = 23898;
const SERVER_LABEL = 'Odal Paper';
const MINECRAFT_VERSION = '1.21.11';
const FABRIC_LOADER_VERSION = '0.19.5';
const FABRIC_PROFILE_URL = `https://meta.fabricmc.net/v2/versions/loader/${MINECRAFT_VERSION}/${FABRIC_LOADER_VERSION}/profile/json`;
const SITE_API = 'odalmc.fr';
// Fichier de mise a jour distinct : version.json est celui du launcher Forge.
// Bascule du 04/09/2026 : ce launcher EST la mise a jour 2.0.0 du launcher Odal
// (meme appId, meme productName) — il lit donc le manifest officiel version.json.
const UPDATE_MANIFEST = 'version.json';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) OdalPaperLauncher/0.1.0 Chrome/124.0.0.0 Safari/537.36';
const CURRENT_VERSION = app.getVersion();
const IS_LOCAL_DEVELOPMENT = !app.isPackaged;
const GAME_DIR = path.join(app.getPath('appData'), '.odalpaper');
// Mods maison obligatoires, epingles par SHA-256 : le launcher refuse de lancer si le
// jar embarque ne correspond pas. Vide tant qu'IslandFactionsGUI et OdalCompanion n'ont
// pas de build NeoForge 1.21.4 ; ajouter { name, sha256 } des qu'ils existent.
const REQUIRED_MODS = [
  // 2.2.x = builds Fabric (les 2.1.0/1.0.0 etaient les builds NeoForge, conserves dans paper/mods-neoforge).
  // 3.4.10 (17/11 soir, + tuiles verrouillees et fleche du tutoriel) : Menu d'Odal sans cadres, 9 icones, police Norse (bitmap), piece d'or (/menu, touche N, 8 icones) en plus de la boite de dialogue.
  // 3.4.15 (21/11) : camera 3e personne a bord du drakkar, commandee par le plugin (id 19).
  // 3.4.25 (02/12) : tuile Carte du /menu (ouvre l'ecran d'OdalCarte), icone « vivante » (halo, souffle, etincelles), icone du marteau pour le Marche des iles.
  // 3.4.32 : tuiles du menu des boutiques avec item_model (icones Mythic / Nexo empruntees a un article).
  // 3.4.33 (05/12) : HUD d'assaut (bandeau, coeur, boussole, equipes, toasts, titres ; paquet 20) a la place du scoreboard et de la barre de boss.
  // 3.4.34 (06/12) : HUD d'assaut compact en haut a droite ; titres Norse pour les entrees de territoire et la conquete (paquet 20, champ grand).
  // 3.4.35 (06/12) : le titre central accepte un sous-titre sur plusieurs lignes (regles de la zone Odal).
  // 3.4.36 (06/12) : onglet Achat/vente : iles du domaine x sur 4 et ce que demande la suivante (niveau d'ile, membres).
  // 3.4.37 retiree le soir meme (Loky : « non ca va pas, reviens comme avant ») : retour a 3.4.36.
  // 3.4.37 (09/12, nouvelle) : boite de dialogue des PNJ en police Norse, reponses aussi au pave numerique ; polices Norse avec repli sur la police du jeu.
  // 3.4.38 (17/12) : le tableau des quetes journalieres dessine par le mod (une epreuve a la fois, Choisir / Abandonner).
  // 3.4.39 (17/12) : portraits des quetes (modeles du serveur), pieces et cles en images, clic sur le Crieur sans bulle.
  // 3.4.42 (17/12) : dialogue des PNJ : seul le nom reste en Norse, le texte et les reponses en police du jeu.
  // 3.4.43 (17/12) : voix des PNJ du tutoriel (34 clips Ogg, edge-tts), jouees par le plugin a l'endroit du PNJ.
  // 3.4.44 (17/12 soir) : Floki parle a l'oral : 13 repliques courtes regenerees (33 clips), plus de boite de dialogue pour lui.
  // 3.4.45 (17/12 soir) : scene du coeur refaite (Floki : la pierre, son projet, « clique dessus »), voix de Floki sans grave artificiel (32 clips).
  // 3.4.46 (17/12 soir) : Floki explique le chantier Resilience a l'ouverture du coeur (deux repliques, 33 clips).
  // 3.4.47 (18/12) : tuto : cadre dore pulsant autour du chantier, fleche « A apporter » sur la ressource.
  // 3.4.48 (18/12) : halte drakkar : Floki annonce les 6 % et les Jetons, envoie a la Boutique batisseur (35 clips).
  // 3.4.49 (18/12) : Floki part vers la pierre sur « Viens, suis-moi » (replique separee) ; drakkar : « tape /island » (36 clips).
  // 3.4.50 (18/12) : retour au spawn : la Boutique d'abord (Huginn gratuit, cadres dores), puis le Guide ; clip heraut_choix refait.
  // 3.4.51 (18/12) : la Boutique presente Huginn apres l'adoption (conversation BoutiqueHuginn, voix Denise) ; le Guide ne parle plus de Huginn (37 clips).
  // 3.4.52 (18/12) : le Guide cite aussi la Carte d'Odal pour acheter une ile a son emplacement (clips choix/apresprime refaits).
  // 3.4.53 (18/12) : Floki dit pourquoi le coeur compte (conquete si frappe, a proteger, deplacable pour le cacher) (38 clips).
  // 3.4.54 (18/12) : « jeune Viking » a la place du nom du joueur dans les repliques (9 clips du Guide refaits, enregistrables par Loky).
  // 3.4.55 (18/12) : prononciation des mots anglais/nordiques dans la voix (claim, spawn, island, Huginn, Basic) ; 9 clips refaits.
  // 3.4.56 (18/12) : Floki parle avec ElevenLabs v3 (voix Callum, 17 clips) ; les autres PNJ restent en edge-tts.
  // 3.4.57 (18/12) : le Guide parle avec ElevenLabs v3 (voix Harry, 16 clips).
  // 3.4.58 (18/12) : Intendant (Bill) et Boutique (Lily) en ElevenLabs v3 : les 38 clips du tutoriel sont en ElevenLabs.
  // 3.4.59 (19/12) : le Guide accueille en une seule replique (objectif du tuto : de quoi acheter sa premiere ile) ; 36 clips.
  // 3.4.60 (19/12) : le Guide verse la cagnotte des le retour (texte direct), puis « libre a toi : rejoindre une ile ou creer la tienne ».
  // 3.4.61 (19/12) : ecran des quetes : recompense par quete (argent + cle ou Tickets de la roue, « × n »), bouton Reclamer pres du Crieur.
  // 3.4.62 (19/12) : Guide : « cagnotte versee, tape /money », et le choix de l'ile cite iles volantes, volcans, classiques (voix Harry refaites).
  // 3.4.63 (19/12) : apres l'achat d'une ile (carte ou marche), la feuille s'ouvre et la fleche designe le bouton TP de la nouvelle terre.
  // 3.4.64 (19/12) : l'Intendant parle avec la voix Adam (ElevenLabs) a la place de Bill.
  { name: 'islandfactionsgui-3.4.64.jar', sha256: 'fe91d67e9baea95836599cf2837592cb48802a843597cc03dde1f23978f0e997' },
  // Compagnons d'Odal 2.0.0 : menu compagnon et cosmetiques (plugin Paper OdalCompanion en face).
  // 2.13.4 (17/11 soir) : six bannieres de categorie refaites (boutique festive, aspect Minecraft).
  // 2.13.17 (03/12) : refonte de l'interface Compagnon (bandeau, onglets horizontaux a icones du jeu, grandes cartes), retour : sauvegardes/avant-restyle-20261202.
  // 2.14.0 (17/12) : boite de dialogue de Huginn (clic droit sur le corbeau : questions proposees selon la situation du joueur + champ libre ; paquets 11/12), polices Norse avec repli sur la police du jeu.
  // 2.14.1 : corps du dialogue dans la police du jeu, seul le nom « Huginn » reste en Norse.
  // 2.14.2 : champ de saisie maison (l'EditBox ne prenait pas le clavier) ; les propositions ont une reponse pre-ecrite cote plugin (1.7.1), l'IA ne parle que pour une question libre.
  // 2.15.0 (24/12) : onglet Caisses (lootbox en Eclats, coffres W6 a poser ; x1 et lot de 5 remise), catalogue paquet 7 etendu (plugin 1.7.12).
  // 2.15.1 (24/12) : l'icone des caisses = le coffre W6 (item_model odal:caisse_*), plugin 1.7.13.
  // 2.15.2 (24/12) : onglet Montures = corne d'appel (les montures sortent par l'objet, plugin 1.7.15).
  // 2.15.3 (24/12) : onglet Montures sans « Mes montures » (une grille, possedees = corne d'appel).
  // 2.15.4 (24/12) : montures = objet d'appel achete a chaque fois (icone de la monture), plugin 1.7.17.
  // 2.15.5 (24/12) : objet d'appel des montures rendu en 3D (rendu special odalcompanion:monture) ; roue Emotecraft : une emote retiree par la synchro revient quand elle est possedee.
  { name: 'odalcompanion-2.15.5.jar', sha256: 'c997c4beea89643a4d63d2912ed3afedbff6396a14fe6b417d70a1894af3e873' },
  // Carte d'Odal : la Dynmap en jeu, minimap, reperes et claims a la souris. Remplace Xaero ;
  // epinglee comme les autres mods maison, le plugin IslandFactions parle son protocole.
  // 2.7.13 (06/12) : la zone Odal ou l'on se tient sous les coordonnees de la minimap.
  // 2.7.14 (06/12) : les textes sous la minimap sont coupes a la largeur de la carte, nom de zone sans parenthese.
  { name: 'odalcarte-2.7.14.jar', sha256: '4a19f2333316abb7e9466afe59dfa102476fee8071de59aec1ff10d3ad80f343' },
];
const LAUNCHER_LOG_DIR = path.join(GAME_DIR, 'logs');
const LAUNCHER_LOG_FILE = path.join(LAUNCHER_LOG_DIR, 'odal-launcher.log');

/** La raison d'un echec reseau, en clair pour le joueur (et dans odal-launcher.log pour nous). */
function raisonReseau(err) {
  const msg = err && err.message ? err.message : String(err);
  if (/timeout/i.test(msg)) return 'le site ne répond pas (délai dépassé)';
  if (/ENOTFOUND|ERR_NAME_NOT_RESOLVED/i.test(msg)) return 'nom odalmc.fr introuvable (DNS)';
  if (/CERT|certificate|ERR_CERT/i.test(msg)) return 'certificat refusé (antivirus ou proxy qui inspecte le HTTPS)';
  if (/ECONNREFUSED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ECONNRESET/i.test(msg)) return 'connexion refusée ou coupée (pare-feu ?)';
  if (/HTTP 403/.test(msg)) return 'accès refusé par le pare-feu de l\'hébergeur (HTTP 403)';
  if (/TOO_MANY_REDIRECTS/i.test(msg)) {
    const cible = (msg.match(/vers (\S+)/) || [])[1];
    return 'le site redirige en boucle' + (cible ? ' vers ' + cible : '') + ' (proxy, antivirus ou pare-feu de l\'hébergeur)';
  }
  if (/HTTP 5\d\d/.test(msg)) return 'erreur du site (' + msg.replace(/.*(HTTP 5\d\d).*/, '$1') + ')';
  return msg;
}

function logToFile(scope, value) {
  try {
    fs.mkdirSync(LAUNCHER_LOG_DIR, { recursive: true });
    const message = value instanceof Error ? (value.stack || value.message) : String(value);
    fs.appendFile(
      LAUNCHER_LOG_FILE,
      `[${new Date().toISOString()}] [${scope}] ${message}${message.endsWith('\n') ? '' : '\n'}`,
      () => {}
    );
  } catch (_) {
    // La journalisation ne doit jamais interrompre le launcher.
  }
}

logToFile('BOOT_SOURCE', `dirname=${__dirname}; packaged=${app.isPackaged}; version=${CURRENT_VERSION}`);

// Electron peut etre lance sans console. Ignorer un tube stdout/stderr ferme
// evite qu'un simple message de diagnostic fasse planter le processus principal.
for (const stream of [process.stdout, process.stderr]) {
  if (stream && typeof stream.on === 'function') {
    stream.on('error', (error) => {
      if (!error || error.code !== 'EPIPE') logToFile('STREAM', error);
    });
  }
}

let mainWindow;
let currentUser = null;
let updateGateOpen = true;
let updateCheckInProgress = false;

// Reessaie le telechargement en cas d'echec transitoire (ex: rate-limit temporaire de l'hebergeur).
async function downloadWithRetries(url, dest, onProgress, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await download(url, dest, onProgress);
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 4000 * attempt));
    }
  }
}

async function checkForUpdates() {
  if (updateCheckInProgress) return;
  updateCheckInProgress = true;
  updateGateOpen = true;
  mainWindow.webContents.send('update-status', { status: 'checking' });

  // A local development launch must keep the files from this workspace.
  // Installing the public launcher over Electron's development executable
  // silently restored the older bundled companion before Minecraft started.
  if (IS_LOCAL_DEVELOPMENT) {
    updateGateOpen = false;
    updateCheckInProgress = false;
    mainWindow.webContents.send('update-status', {
      status: 'up-to-date',
      version: `${CURRENT_VERSION} local`
    });
    return;
  }

  try {
    const data = await httpsGet(`https://${SITE_API}/${UPDATE_MANIFEST}`);
    const remote = JSON.parse(data);
    if (!remote.version || !isNewerVersion(remote.version, CURRENT_VERSION)) {
      updateGateOpen = false;
      mainWindow.webContents.send('update-status', { status: 'up-to-date', version: CURRENT_VERSION });
      return;
    }

    const url = process.platform === 'win32' ? remote.windows : remote.mac;
    if (!url) throw new Error('Lien de mise a jour manquant');
    mainWindow.webContents.send('update-status', { status: 'downloading', version: remote.version });

    if (process.platform === 'win32') {
      // Windows : télécharge + remplace + relance automatiquement
      const os = require('os');
      const tmpExe = path.join(os.tmpdir(), 'OdalPaperLauncherUpdate.exe');
      await downloadWithRetries(url, tmpExe, (p) => {
        mainWindow.webContents.send('update-status', { status: 'progress', progress: Math.round(p * 100) });
      });

      const currentExe = process.execPath;
      const installDir = path.dirname(currentExe);
      const batPath = path.join(os.tmpdir(), 'odalpaper_update.bat');
      const logPath = path.join(os.tmpdir(), 'odalpaper_update_log.txt');
      // version.json pointe vers l'installeur NSIS complet, pas un simple exe autonome :
      // il faut l'executer silencieusement (/S) en ciblant le meme dossier (/D=...) pour
      // mettre a jour l'installation existante, plutot que de copier le fichier par-dessus
      // (ce qui lancait l'assistant d'installation lui-meme et pouvait creer une 2e install).
      // Important : pas de goto imbrique dans un bloc if(...) parenthese, c'est instable en batch
      // et peut faire planter le script instantanement sans rien faire.
      const batScript = [
        '@echo off',
        `set LOG="${logPath}"`,
        `set INSTALLER="${tmpExe}"`,
        `set DST="${currentExe}"`,
        'echo Debut mise a jour > %LOG% 2>&1',
        'set tries=0',
        ':installretry',
        'timeout /t 1 /nobreak > nul',
        `%INSTALLER% /S /D=${installDir} >> %LOG% 2>&1`,
        'if not errorlevel 1 goto installed',
        'set /a tries+=1',
        'echo tentative %tries% echouee >> %LOG%',
        'if %tries% lss 25 goto installretry',
        'echo ECHEC apres 25 tentatives >> %LOG%',
        'goto end',
        ':installed',
        'echo Installation reussie, relance >> %LOG%',
        'timeout /t 1 /nobreak > nul',
        'start "" %DST%',
        'del %INSTALLER% >nul 2>&1',
        ':end',
        'del "%~f0"',
        ''
      ].join('\r\n');
      fs.writeFileSync(batPath, batScript);

      cp.spawn('cmd.exe', ['/c', batPath], { detached: true, stdio: 'ignore' }).unref();
      app.quit();

    } else {
      // Mac : télécharge le DMG et l'ouvre (installation manuelle requise sans signing)
      const os = require('os');
      const tmpDmg = path.join(os.tmpdir(), `OdalPaperLauncher-${remote.version}.dmg`);
      await downloadWithRetries(url, tmpDmg, (p) => {
        mainWindow.webContents.send('update-status', { status: 'progress', progress: Math.round(p * 100) });
      });
      mainWindow.webContents.send('update-status', { status: 'mac-ready', path: tmpDmg });
      shell.openPath(tmpDmg);
    }
  } catch(e) {
    logToFile('UPDATE', e);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-status', {
        status: 'error',
        message: 'Impossible de vérifier la mise à jour. Réessaie pour accéder au launcher.'
      });
    }
  } finally {
    updateCheckInProgress = false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1200,
    minHeight: 700,
    frame: false,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile('index.html');
  mainWindow.webContents.once('did-finish-load', checkForUpdates);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.on('minimize', () => mainWindow.minimize());
ipcMain.on('close', () => app.quit());
ipcMain.on('open-url', (e, url) => shell.openExternal(url));

ipcMain.handle('get-version', () => CURRENT_VERSION);
ipcMain.handle('get-site-api', () => SITE_API);
ipcMain.handle('retry-update', async () => {
  await checkForUpdates();
  return { success: !updateGateOpen };
});

ipcMain.handle('logout', () => {
  currentUser = null;
  return { success: true };
});

const GAME_FOLDERS = {
  resourcepacks: 'resourcepacks',
  shaderpacks: 'shaderpacks',
  screenshots: 'screenshots',
  crashreports: 'crash-reports',
  logs: 'logs'
};

ipcMain.handle('open-game-folder', (event, key) => {
  const sub = GAME_FOLDERS[key];
  if (!sub) return { success: false };
  const dir = path.join(GAME_DIR, sub);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
  return { success: true };
});

ipcMain.handle('pick-skin-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choisir un skin (PNG 64x64)',
    filters: [{ name: 'Images PNG', extensions: ['png'] }],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

// Upload direct vers le site : upload_skin.php sauvegarde le PNG (servi ensuite par
// skin_full.php/skin_head.php), genere la texture signee via MineSkin et met a jour
// SkinsRestorer, donc le skin est aussi applique en jeu sans etape supplementaire.
ipcMain.handle('upload-skin', async (event, filePath) => {
  if (!currentUser) return { success: false, error: 'Non connecté' };
  try {
    const result = await httpsPostMultipart(`https://${SITE_API}/api/upload_skin.php`, { user: currentUser.username }, filePath, 'skin');
    if (result.error) return { success: false, error: result.error };
    return { success: true };
  } catch (err) {
    logToFile('site', err);
    return { success: false, error: 'Impossible de contacter le serveur Odal : ' + raisonReseau(err) };
  }
});

ipcMain.handle('get-server-status', async () => {
  try {
    const result = await mcStatus(SERVER_IP, SERVER_PORT, { timeout: 5000 });
    const sample = Array.isArray(result.players.sample) ? result.players.sample : [];
    const names = sample.map((p) => (p && p.name) || '').filter((n) => /^[A-Za-z0-9_]{1,16}$/.test(n)).sort((a, b) => a.localeCompare(b));
    return { online: true, players: result.players.online, max: result.players.max, names };
  } catch (err) {
    return { online: false };
  }
});

const MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
function dateCourte(value) {
  const d = new Date(String(value || '').replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return String(value || '');
  return `${String(d.getDate()).padStart(2, '0')} ${MOIS_FR[d.getMonth()]} ${d.getFullYear()}`;
}

ipcMain.handle('get-news', async () => {
  // Les actualites publiees sur le site, telles que les redige l'equipe : plus de fichier a
  // mettre a jour a la main pour le launcher.
  try {
    const data = await httpsGet(`https://${SITE_API}/api/news.php?action=list&limit=8`);
    const parsed = JSON.parse(data);
    const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.news) ? parsed.news : []);
    if (items.length) {
      return items.map((n) => ({
        id: n.id,
        date: dateCourte(n.created_at),
        title: n.title,
        excerpt: n.excerpt || ''
      }));
    }
  } catch (err) {
    logToFile('NEWS', 'Liste du site indisponible : ' + err.message);
  }
  try {
    const data = await httpsGet(`https://${SITE_API}/news.json`);
    const news = JSON.parse(data);
    return Array.isArray(news) ? news : [];
  } catch (err) {
    return [];
  }
});

// Stocke plusieurs comptes (chiffres) pour permettre de switcher sans retaper le mot de passe.
const ACCOUNTS_PATH = path.join(app.getPath('userData'), 'accounts.enc');
const OLD_CREDS_PATH = path.join(app.getPath('userData'), 'saved-account.enc');
const LAST_ACCOUNT_PATH = path.join(app.getPath('userData'), 'last-account.json');

function loadAccounts() {
  try {
    if (fs.existsSync(ACCOUNTS_PATH) && safeStorage.isEncryptionAvailable()) {
      const encrypted = fs.readFileSync(ACCOUNTS_PATH);
      return JSON.parse(safeStorage.decryptString(encrypted));
    }
    // Migration depuis l'ancien systeme mono-compte
    if (fs.existsSync(OLD_CREDS_PATH) && safeStorage.isEncryptionAvailable()) {
      const encrypted = fs.readFileSync(OLD_CREDS_PATH);
      const old = JSON.parse(safeStorage.decryptString(encrypted));
      const migrated = [old];
      saveAccounts(migrated);
      fs.unlinkSync(OLD_CREDS_PATH);
      return migrated;
    }
  } catch (err) {}
  return [];
}

function saveAccounts(accounts) {
  if (!safeStorage.isEncryptionAvailable()) return false;
  fs.writeFileSync(ACCOUNTS_PATH, safeStorage.encryptString(JSON.stringify(accounts)));
  return true;
}

function setLastAccount(username) {
  try { fs.writeFileSync(LAST_ACCOUNT_PATH, JSON.stringify({ username })); } catch (err) {}
}

ipcMain.handle('get-accounts', () => loadAccounts().map((a) => ({ username: a.username })));

ipcMain.handle('get-last-account', () => {
  try { return JSON.parse(fs.readFileSync(LAST_ACCOUNT_PATH, 'utf8')); } catch (err) { return null; }
});

ipcMain.handle('save-credentials', (event, username, password) => {
  try {
    const accounts = loadAccounts().filter((a) => a.username.toLowerCase() !== username.toLowerCase());
    accounts.push({ username, password });
    saveAccounts(accounts);
    setLastAccount(username);
    return { success: true };
  } catch (err) {
    return { success: false };
  }
});

ipcMain.handle('remove-account', (event, username) => {
  try {
    const accounts = loadAccounts().filter((a) => a.username.toLowerCase() !== username.toLowerCase());
    saveAccounts(accounts);
    const last = fs.existsSync(LAST_ACCOUNT_PATH) ? JSON.parse(fs.readFileSync(LAST_ACCOUNT_PATH, 'utf8')) : null;
    if (last && last.username.toLowerCase() === username.toLowerCase()) fs.unlinkSync(LAST_ACCOUNT_PATH);
    return { success: true };
  } catch (err) {
    return { success: false };
  }
});

ipcMain.handle('login-with-saved-account', async (event, username) => {
  const account = loadAccounts().find((a) => a.username.toLowerCase() === username.toLowerCase());
  if (!account) return { success: false, error: 'Compte introuvable' };
  try {
    const result = await httpsPost(`https://${SITE_API}/api/launcher_auth.php`, { username: account.username, password: account.password });
    if (result.error) return { success: false, error: result.error };
    currentUser = { username: result.username, token: result.token };
    setLastAccount(result.username);
    return { success: true, username: result.username, grade: result.grade, badge: result.badge ?? null, titre: result.titre ?? null };
  } catch (err) {
    logToFile('site', err);
    return { success: false, error: 'Impossible de contacter le serveur Odal : ' + raisonReseau(err) };
  }
});

const SETTINGS_PATH = path.join(app.getPath('userData'), 'settings.json');
const DEFAULT_SETTINGS = { ramGB: 4, closeOnLaunch: false, afterLaunch: 'minimize' };

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    return Object.assign({}, DEFAULT_SETTINGS, saved);
  } catch (err) {
    return Object.assign({}, DEFAULT_SETTINGS);
  }
}

ipcMain.handle('get-settings', () => loadSettings());

ipcMain.handle('save-settings', (event, settings) => {
  try {
    const merged = Object.assign({}, loadSettings(), settings);
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged));
    return { success: true };
  } catch (err) {
    return { success: false };
  }
});

ipcMain.handle('get-system-memory-gb', () => {
  return Math.max(2, Math.floor(require('os').totalmem() / (1024 ** 3)));
});

// launcher_auth.php verifie les identifiants ET cree la session dans odal_sessions
// que le serveur Minecraft controle via validate_session.php avant d'accepter la connexion.
ipcMain.handle('login-site', async (event, username, password) => {
  try {
    const result = await httpsPost(`https://${SITE_API}/api/launcher_auth.php`, { username, password });
    if (result.error) return { success: false, error: result.error };
    currentUser = { username: result.username, token: result.token };
    return { success: true, username: result.username, grade: result.grade, badge: result.badge ?? null, titre: result.titre ?? null };
  } catch (err) {
    logToFile('site', err);
    return { success: false, error: 'Impossible de contacter le serveur Odal : ' + raisonReseau(err) };
  }
});

ipcMain.handle('register-site', async (event, mc_username, email, password) => {
  try {
    const result = await httpsPost(`https://${SITE_API}/api/register.php`, { mc_username, email, password });
    if (result.error) return { success: false, error: result.error };

    const session = await httpsPost(`https://${SITE_API}/api/launcher_auth.php`, { username: mc_username, password });
    if (session.error) {
      // E-mail à confirmer avant de jouer (obligatoire depuis le 19/12/2026) : une consigne, pas une panne.
      if (/non v[ée]rifi/i.test(session.error)) {
        return { success: false, created: true, error: 'Compte créé ! Un e-mail de confirmation vient de partir à ' + email
          + ' (regarde aussi les spams). Clique le lien qu\'il contient, puis connecte-toi ici avec ton pseudo.' };
      }
      return { success: false, error: 'Compte créé, mais session de jeu impossible : ' + session.error };
    }

    currentUser = { username: result.mc_username, token: session.token };
    return { success: true, username: result.mc_username, grade: session.grade, badge: session.badge ?? null, titre: session.titre ?? null };
  } catch (err) {
    logToFile('site', err);
    return { success: false, error: 'Impossible de contacter le serveur Odal : ' + raisonReseau(err) };
  }
});

ipcMain.handle('launch', async (event) => {
  if (updateGateOpen) {
    return {
      success: false,
      error: 'La vérification de mise à jour doit se terminer avant de jouer.'
    };
  }

  const modsDir = path.join(GAME_DIR, 'mods');
  if (!fs.existsSync(modsDir)) fs.mkdirSync(modsDir, { recursive: true });

  send(event, 'step', { step: 1, label: 'Java' });
  send(event, 'status', 'Vérification de Java 21...');
  send(event, 'progress', 5);
  const javaPath = await ensureJava21(GAME_DIR, event);

  send(event, 'step', { step: 2, label: 'Mods et configuration' });
  send(event, 'status', 'Vérification des mods...');
  send(event, 'progress', 45);
  await syncMods(modsDir, event);
  ensureDistantHorizonsDefault(GAME_DIR);
  // Distant Horizons se mettait a jour tout seul par-dessus la version epinglee : plus jamais.
  disableDistantHorizonsAutoUpdate(GAME_DIR);
  ensureShoulderSurfingDefault(GAME_DIR);
  ensureCustomSkinLoaderConfig(GAME_DIR);
  ensureBundledResourcePacks(GAME_DIR, path.join(__dirname, 'resourcepacks-pack'));
  // Emotes Emotecraft (pack Izzy converti) : plugin Emotecraft cote serveur, mod cote client.
  ensureBundledEmotes(GAME_DIR, path.join(__dirname, 'emotes-pack'));

  writeServersDat(GAME_DIR);

  // Fabric n'a pas d'installateur : son profil de version est un simple JSON
  // servi par meta.fabricmc.net, que MCLC sait lancer en version custom.
  const FABRIC_PROFILE = `fabric-loader-${FABRIC_LOADER_VERSION}-${MINECRAFT_VERSION}`;
  const profileJson = path.join(GAME_DIR, 'versions', FABRIC_PROFILE, `${FABRIC_PROFILE}.json`);
  send(event, 'step', { step: 3, label: 'Fichiers du jeu' });
  if (!fs.existsSync(profileJson)) {
    send(event, 'status', 'Installation de Fabric...');
    fs.mkdirSync(path.dirname(profileJson), { recursive: true });
    await download(FABRIC_PROFILE_URL, profileJson);
    const controle = JSON.parse(fs.readFileSync(profileJson, 'utf8'));
    if (controle.id !== FABRIC_PROFILE) {
      fs.unlinkSync(profileJson);
      throw new Error("L'installation de Fabric a échoué (profil inattendu)");
    }
  }
  const profil = JSON.parse(fs.readFileSync(profileJson, 'utf8'));

  send(event, 'status', 'Vérification des fichiers du jeu...');
  send(event, 'progress', 60);

  const launcher = new Client();

  const LIBELLES_TELECHARGEMENT = {
    assets: 'ressources du jeu',
    natives: 'bibliothèques natives',
    classes: 'bibliothèques Java',
    'classes-maven-custom': 'bibliothèques Fabric',
    'classes-custom': 'bibliothèques Fabric',
    'client-jar': 'client Minecraft'
  };
  launcher.on('progress', (e) => {
    const p = 60 + Math.round((e.task / e.total) * 35);
    send(event, 'progress', p);
    const quoi = LIBELLES_TELECHARGEMENT[e.type] || e.type;
    send(event, 'status', `Téléchargement des ${quoi} (${e.task} / ${e.total})`);
  });

  launcher.on('close', () => {
    send(event, 'status', 'Le jeu est fermé.');
    send(event, 'progress', 0);
    send(event, 'game-closed');
    // Le launcher revient au premier plan quand le jeu se ferme, pour relancer en un clic.
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
    }
  });

  launcher.on('data', (data) => {
    logToFile('MINECRAFT', data);
  });

  const auth = currentUser ? Authenticator.getAuth(currentUser.username) : Authenticator.getAuth('Joueur');
  const settings = loadSettings();

  // La session du site dure 24 h : on la rouvre a chaque lancement quand le compte est
  // enregistre, pour que le jeton transmis au jeu soit toujours frais.
  if (currentUser) {
    const saved = loadAccounts().find((a) => a.username.toLowerCase() === currentUser.username.toLowerCase());
    if (saved) {
      try {
        const fresh = await httpsPost(`https://${SITE_API}/api/launcher_auth.php`, { username: saved.username, password: saved.password });
        if (fresh && fresh.token) currentUser.token = fresh.token;
      } catch (err) {
        logToFile('AUTH', 'Session non renouvelee : ' + err.message);
      }
    }
  }
  // Le jeton part au jeu ; le mod Odal le renvoie au serveur, et OdalAuth refuse quiconque
  // ne l'a pas : c'est ce qui empeche de se connecter sous le pseudo d'un autre.
  const jvmArgs = (profil.arguments && profil.arguments.jvm || []).filter((a) => typeof a === 'string');
  if (currentUser && currentUser.token) jvmArgs.push(`-Dodal.session=${currentUser.token}`);

  await launcher.launch({
    authorization: auth,
    root: GAME_DIR,
    version: {
      number: MINECRAFT_VERSION,
      type: 'release',
      custom: FABRIC_PROFILE
    },
    javaPath,
    // MCLC applique bien les arguments JEU du JSON custom, mais pas ses
    // arguments JVM : on ne transmet donc que ces derniers (lecon du profil
    // NeoForge, valable pour le -DFabricMcEmu du profil Fabric).
    customArgs: jvmArgs,
    memory: { max: `${settings.ramGB}G`, min: '1G' }
  });

  send(event, 'step', { step: 4, label: 'Lancement' });
  send(event, 'progress', 100);
  send(event, 'status', 'Jeu lancé !');
  send(event, 'game-started');

  const apres = settings.afterLaunch || (settings.closeOnLaunch ? 'close' : 'minimize');
  if (apres === 'close') {
    app.quit();
  } else if (apres === 'minimize' && mainWindow && !mainWindow.isDestroyed()) {
    // Le jeu prend l'ecran : le launcher s'efface dans la barre des taches.
    setTimeout(() => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize(); }, 1500);
  }
  return { success: true };
});

// Reparation : on retire tous les jars du dossier mods, puis la synchronisation habituelle
// les remet depuis le pack embarque. Les configurations du pack sont reecrites aussi.
ipcMain.handle('repair-mods', async (event) => {
  if (updateGateOpen) return { success: false, error: 'Attends la fin de la vérification de mise à jour.' };
  const modsDir = path.join(GAME_DIR, 'mods');
  if (!fs.existsSync(modsDir)) fs.mkdirSync(modsDir, { recursive: true });
  try {
    for (const file of fs.readdirSync(modsDir)) {
      if (!file.toLowerCase().endsWith('.jar')) continue;
      try {
        fs.unlinkSync(path.join(modsDir, file));
      } catch (err) {
        if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
          return { success: false, error: 'Ferme le jeu avant de réparer : ' + file + ' est encore utilisé.' };
        }
        throw err;
      }
    }
    send(event, 'step', { step: 2, label: 'Réinstallation des mods' });
    await syncMods(modsDir, event);
    ensureDistantHorizonsDefault(GAME_DIR);
    disableDistantHorizonsAutoUpdate(GAME_DIR);
    ensureShoulderSurfingDefault(GAME_DIR);
    ensureCustomSkinLoaderConfig(GAME_DIR);
    ensureBundledResourcePacks(GAME_DIR, path.join(__dirname, 'resourcepacks-pack'));
    ensureBundledEmotes(GAME_DIR, path.join(__dirname, 'emotes-pack'));
    const count = fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.jar')).length;
    send(event, 'progress', 0);
    send(event, 'status', '');
    logToFile('REPAIR', `mods reinstalles : ${count}`);
    return { success: true, count };
  } catch (err) {
    logToFile('REPAIR', err);
    send(event, 'progress', 0);
    return { success: false, error: String(err && err.message ? err.message : err) };
  }
});

function findJavaw(gameDir) {
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  const exe = isWin ? 'javaw.exe' : 'java';

  // 1. Java 21 deja installe par ce launcher
  const bundled = findFileRecursive(path.join(gameDir, 'runtime', 'temurin21'), exe);
  if (bundled) return bundled;
  // 2. JAVA_HOME
  if (process.env.JAVA_HOME) {
    const p = path.join(process.env.JAVA_HOME, 'bin', exe);
    if (fs.existsSync(p)) return p;
  }
  // 3. Emplacements courants
  const candidates = isWin ? [
    'C:\\Program Files\\Java\\jdk-21\\bin\\javaw.exe',
    'C:\\Program Files\\Eclipse Adoptium\\jdk-21\\bin\\javaw.exe',
    'C:\\Program Files\\Microsoft\\jdk-21\\bin\\javaw.exe',
  ] : isMac ? [
    '/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home/bin/java',
    '/usr/local/opt/openjdk@21/bin/java',
    '/opt/homebrew/opt/openjdk@21/bin/java',
  ] : [];
  const found = candidates.find(p => fs.existsSync(p));
  return found || undefined;
}

// Minecraft 1.21.4 / NeoForge 21.4 exigent Java 21 : un Java qui tourne mais en 17
// ne suffit pas, on lit le numero majeur dans la sortie de `-version`.
function checkJavaWorks(javaPath) {
  return new Promise((resolve) => {
    execFile(javaPath, ['-version'], (error, stdout, stderr) => {
      if (error) return resolve(false);
      const match = /version "(\d+)/.exec(`${stdout}${stderr}`);
      resolve(!!match && parseInt(match[1], 10) >= 21);
    });
  });
}

function findFileRecursive(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.name.toLowerCase() === filename.toLowerCase()) {
      return full;
    }
  }
  return null;
}

// Telecharge et installe un Java 21 (Eclipse Temurin) portable si le joueur n'en a pas deja un qui convient.
async function ensureJava21(gameDir, event) {
  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'javaw.exe' : 'java';

  const existing = findJavaw(gameDir);
  if (existing && await checkJavaWorks(existing)) return existing;

  const runtimeDir = path.join(gameDir, 'runtime', 'temurin21');
  let found = findFileRecursive(runtimeDir, exeName);
  if (found && await checkJavaWorks(found)) return found;

  send(event, 'status', 'Téléchargement de Java 21...');
  fs.mkdirSync(runtimeDir, { recursive: true });

  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const osName = isWin ? 'windows' : 'mac';
  const archiveUrl = `https://api.adoptium.net/v3/binary/latest/21/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;
  const archivePath = path.join(app.getPath('temp'), isWin ? 'odalpaper-temurin21.zip' : 'odalpaper-temurin21.tar.gz');

  await download(archiveUrl, archivePath, (p) => {
    send(event, 'progress', 40 + Math.round(p * 5));
  });

  send(event, 'status', 'Installation de Java 21...');
  if (isWin) {
    const extractZip = require('extract-zip');
    await extractZip(archivePath, { dir: runtimeDir });
  } else {
    const tar = require('tar');
    await tar.x({ file: archivePath, cwd: runtimeDir });
  }
  fs.unlinkSync(archivePath);

  found = findFileRecursive(runtimeDir, exeName);
  if (!found || !(await checkJavaWorks(found))) {
    throw new Error("Impossible d'installer Java 21 automatiquement");
  }
  return found;
}

function writeServersDat(gameDir) {
  const dest = path.join(gameDir, 'servers.dat');
  const buf = Buffer.alloc(512);
  let o = 0;
  const str = (name, val) => {
    const nb = Buffer.from(name, 'utf8');
    const vb = Buffer.from(val, 'utf8');
    buf[o++] = 8;
    buf.writeUInt16BE(nb.length, o); o += 2;
    nb.copy(buf, o); o += nb.length;
    buf.writeUInt16BE(vb.length, o); o += 2;
    vb.copy(buf, o); o += vb.length;
  };
  const byte = (name, val) => {
    const nb = Buffer.from(name, 'utf8');
    buf[o++] = 1;
    buf.writeUInt16BE(nb.length, o); o += 2;
    nb.copy(buf, o); o += nb.length;
    buf.writeInt8(val, o); o += 1;
  };
  buf[o++] = 10; buf.writeUInt16BE(0, o); o += 2;
  buf[o++] = 9;
  const listName = Buffer.from('servers', 'utf8');
  buf.writeUInt16BE(listName.length, o); o += 2;
  listName.copy(buf, o); o += listName.length;
  buf[o++] = 10;
  buf.writeInt32BE(1, o); o += 4;
  str('ip', `${SERVER_IP}:${SERVER_PORT}`);
  str('name', SERVER_LABEL);
  // Le pack Odal est obligatoire et provient de notre propre serveur. En
  // enregistrant ce choix dans servers.dat, Minecraft le telecharge sans
  // afficher l'ecran de confirmation a chaque installation du launcher.
  byte('acceptTextures', 1);
  buf[o++] = 0;
  buf[o++] = 0;
  fs.writeFileSync(dest, buf.slice(0, o));
}

async function syncMods(modsDir, event) {
  const manifest = path.join(__dirname, 'mods-manifest.json');
  logToFile('MOD_SOURCE', `manifest=${manifest}; modsDir=${modsDir}`);
  if (!fs.existsSync(manifest)) return;

  const mods = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const platformMods = getPlatformMods(mods);
  const expectedJars = new Set(platformMods.map((mod) => mod.name.toLowerCase()));
  const packagedPackDir = path.join(process.resourcesPath, 'mods-pack');
  const archivedPackDir = path.join(__dirname, 'mods-pack');
  const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

  // Porte d'integrite : chaque mod maison epingle doit etre dans le manifeste, present
  // dans le pack embarque, et correspondre a l'empreinte attendue.
  for (const required of REQUIRED_MODS) {
    const source = path.join(archivedPackDir, required.name);
    if (!expectedJars.has(required.name.toLowerCase()) || !fs.existsSync(source)) {
      throw new Error(`Le mod obligatoire ${required.name} manque dans le launcher`);
    }
    if (sha256Of(source) !== required.sha256) {
      throw new Error(`La version embarquée de ${required.name} est incorrecte`);
    }
  }

  // Le dossier du launcher est la source de verite : supprimer tout ancien
  // mod retire du pack pour que les joueurs aient exactement la meme liste.
  // Sous Windows, un jar charge par un Minecraft encore ouvert ne peut pas etre
  // supprime : on le dit clairement au lieu de rester fige sur la verification.
  if (fs.existsSync(modsDir)) {
    for (const file of fs.readdirSync(modsDir)) {
      if (file.toLowerCase().endsWith('.jar') &&
          !expectedJars.has(file.toLowerCase())) {
        try {
          fs.unlinkSync(path.join(modsDir, file));
        } catch (err) {
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
            throw new Error('Ferme le Minecraft déjà ouvert puis relance : ' +
                'le mod ' + file + ' est utilisé par le jeu en cours.');
          }
          throw err;
        }
      }
    }
  }

  for (let i = 0; i < platformMods.length; i++) {
    const mod = platformMods[i];
    const dest = path.join(modsDir, mod.name);
    const externalSrc = path.join(packagedPackDir, mod.name);
    const archivedSrc = path.join(archivedPackDir, mod.name);
    const localSrc = fs.existsSync(externalSrc) ? externalSrc : archivedSrc;

    if (fs.existsSync(dest)) {
      if (fs.existsSync(localSrc)) {
        const filesDiffer = fs.statSync(localSrc).size !== fs.statSync(dest).size
          || sha256Of(localSrc) !== sha256Of(dest);
        if (filesDiffer) {
          send(event, 'status', `Mise à jour : ${mod.name}`);
          try {
            fs.copyFileSync(localSrc, dest);
          } catch (err) {
            if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
              throw new Error('Ferme le Minecraft déjà ouvert puis relance : ' +
                  'le mod ' + mod.name + ' est utilisé par le jeu en cours.');
            }
            throw err;
          }
        }
      }
      send(event, 'progress', 45 + Math.round(((i + 1) / platformMods.length) * 15));
      continue;
    }

    if (fs.existsSync(localSrc)) {
      send(event, 'status', `Copie : ${mod.name}`);
      fs.copyFileSync(localSrc, dest);
    } else if (mod.url && mod.url !== 'URL_A_REMPLIR') {
      send(event, 'status', `Téléchargement : ${mod.name}`);
      await download(mod.url, dest);
    } else {
      send(event, 'status', `Mod manquant : ${mod.name}`);
    }

    send(event, 'progress', 45 + Math.round(((i + 1) / platformMods.length) * 15));
  }

  // Dernier controle avant le lancement : le jar en place doit etre celui epingle.
  for (const required of REQUIRED_MODS) {
    const dest = path.join(modsDir, required.name);
    if (!fs.existsSync(dest) || sha256Of(dest) !== required.sha256) {
      send(event, 'status', `Mise à jour obligatoire : ${required.name}`);
      try {
        fs.copyFileSync(path.join(archivedPackDir, required.name), dest);
      } catch (err) {
        if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
          throw new Error('Ferme le Minecraft déjà ouvert puis relance : ' +
              'le mod ' + required.name + ' est utilisé par le jeu en cours.');
        }
        throw err;
      }
    }
  }
}

function download(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const follow = (u, redirectsLeft) => {
      const mod = u.startsWith('https') ? https : require('http');
      const req = mod.get(u, { timeout: 30000, headers: { 'User-Agent': USER_AGENT } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error('Trop de redirections'));
          return follow(res.headers.location, redirectsLeft - 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Téléchargement échoué (HTTP ${res.statusCode})`));
        }
        const total = parseInt(res.headers['content-length'] || '0');
        let received = 0;
        const file = fs.createWriteStream(dest);
        res.on('data', (chunk) => {
          received += chunk.length;
          if (onProgress && total) onProgress(received / total);
        });
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
        file.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('Le serveur ne répond pas (timeout)')));
      req.on('error', reject);
    };
    follow(url, 5);
  });
}

function send(event, channel, data) {
  if (event && event.sender && !event.sender.isDestroyed()) {
    event.sender.send(channel, data);
  }
}

// Les appels au site passent par la pile reseau de Chromium (electron.net), pas par le module
// https de Node : Chromium lit le magasin de certificats de Windows et les reglages de proxy du
// systeme. Un antivirus qui inspecte le HTTPS ou un proxy d'entreprise, invisibles pour le
// navigateur, faisaient echouer Node avec un certificat inconnu — et le joueur ne pouvait plus se
// connecter sans desactiver sa protection.
function netRequest(method, url, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let termine = false;
    const finir = (fn, valeur) => {
      if (termine) return;
      termine = true;
      clearTimeout(minuterie);
      fn(valeur);
    };
    // Redirections suivies a la main (5 au plus) : chaque cible est journalisee, et le message
    // d'erreur la cite — un ERR_TOO_MANY_REDIRECTS nu ne disait pas QUI redirigeait (proxy,
    // antivirus, pare-feu de l'hebergeur). Les cookies de session sont envoyes : certaines
    // protections posent un cookie puis redirigent vers la meme adresse, et sans cookie ca boucle.
    const redirections = [];
    // Jamais de cache : sans ces en-tetes, Chromium resservait un version.json vieux de plusieurs
    // heures (fraicheur heuristique sur Last-Modified) et le launcher ne voyait pas la mise a jour.
    const entetes = { 'User-Agent': USER_AGENT, 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' };
    if (body != null) entetes['Content-Type'] = 'application/json';
    const req = net.request({ method, url, redirect: 'manual', useSessionCookies: true, headers: entetes });
    req.on('redirect', (statusCode, methode, cible) => {
      redirections.push(cible);
      logToFile('REDIRECT', `${statusCode} ${methode} ${url} -> ${cible}`);
      if (redirections.length > 5) {
        try { req.abort(); } catch (_) {}
        return finir(reject, new Error('ERR_TOO_MANY_REDIRECTS vers ' + cible));
      }
      req.followRedirect();
    });
    const minuterie = setTimeout(() => {
      try { req.abort(); } catch (_) {}
      finir(reject, new Error('Le serveur ne répond pas (timeout)'));
    }, timeoutMs);
    req.on('response', (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => finir(resolve, { status: res.statusCode, body: raw }));
      res.on('error', (err) => finir(reject, err));
    });
    req.on('error', (err) => {
      if (redirections.length && err && !/TOO_MANY_REDIRECTS/.test(err.message || '')) {
        err.message = (err.message || String(err)) + ' (apres redirection vers ' + redirections[redirections.length - 1] + ')';
      }
      finir(reject, err);
    });
    if (body != null) req.write(body);
    req.end();
  });
}

// Second chemin : la pile Node (module https). Elle ignore le proxy systeme et le magasin de
// certificats de Windows — c'est precisement ce qui en fait une issue de secours quand la pile
// Chromium tourne en rond (proxy, PAC, controle parental, protection qui redirige). Et l'inverse
// est vrai : un antivirus qui inspecte le HTTPS fait echouer Node mais pas Chromium. Les deux piles
// sont essayees dans l'ordre, sans rien demander au joueur. Redirections suivies a la main (5 max)
// et journalisees comme pour netRequest.
function nodeRequest(method, url, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const redirections = [];
    const lancer = (methode, cible, corps) => {
      const u = new URL(cible);
      const mod = u.protocol === 'https:' ? https : require('http');
      const entetes = { 'User-Agent': USER_AGENT };
      if (corps != null) {
        entetes['Content-Type'] = 'application/json';
        entetes['Content-Length'] = Buffer.byteLength(corps);
      }
      const req = mod.request({ hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search,
        method: methode, timeout: timeoutMs, headers: entetes }, (res) => {
        const statut = res.statusCode;
        if ([301, 302, 303, 307, 308].includes(statut) && res.headers.location) {
          res.resume();
          const suivante = new URL(res.headers.location, cible).toString();
          redirections.push(suivante);
          logToFile('REDIRECT-NODE', `${statut} ${methode} ${cible} -> ${suivante}`);
          if (redirections.length > 5) return reject(new Error('ERR_TOO_MANY_REDIRECTS vers ' + suivante));
          // Comme un navigateur : 301/302/303 repartent en GET sans corps, 307/308 gardent tout.
          const garder = statut === 307 || statut === 308;
          return lancer(garder ? methode : 'GET', suivante, garder ? corps : null);
        }
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => resolve({ status: statut, body: raw }));
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('Le serveur ne répond pas (timeout)')));
      req.on('error', reject);
      if (corps != null) req.write(corps);
      req.end();
    };
    lancer(method, url, body);
  });
}

async function requeteSite(method, url, body, timeoutMs) {
  let premiere;
  try {
    return await netRequest(method, url, body, timeoutMs);
  } catch (err) {
    premiere = err;
    logToFile('site', `pile Chromium en echec (${err && err.message}) — second essai par la pile Node`);
  }
  try {
    const res = await nodeRequest(method, url, body, timeoutMs);
    logToFile('site', 'pile Node : reponse HTTP ' + res.status);
    return res;
  } catch (err2) {
    logToFile('site', `pile Node en echec aussi (${err2 && err2.message})`);
    const e = new Error((premiere && premiere.message) || String(premiere));
    e.secondEssai = err2;
    throw e;
  }
}

async function httpsGetOnce(url, timeoutMs) {
  const res = await requeteSite('GET', url, null, timeoutMs);
  if (res.status < 200 || res.status >= 300) throw new Error('HTTP ' + res.status);
  return res.body;
}

async function httpsGet(url, retries = 1, timeoutMs = 10000) {
  try {
    return await httpsGetOnce(url, timeoutMs);
  } catch (err) {
    if (retries > 0) return httpsGet(url, retries - 1, timeoutMs);
    throw err;
  }
}

async function httpsPostOnce(url, data, timeoutMs) {
  const res = await requeteSite('POST', url, JSON.stringify(data), timeoutMs);
  try {
    return JSON.parse(res.body);
  } catch (e) {
    // Une page HTML a la place du JSON : pare-feu de l'hebergeur, page d'erreur, proxy...
    throw new Error('Réponse invalide (HTTP ' + res.status + ')');
  }
}

// TigerProtect (pare-feu o2switch) bloque toute 2e requete arrivant trop vite apres la
// premiere : on impose donc un espacement minimum entre deux POST, quel que soit l'appelant.
let lastPostAt = 0;
const MIN_POST_INTERVAL_MS = 2000;

async function httpsPost(url, data, retries = 2, timeoutMs = 10000) {
  const wait = lastPostAt + MIN_POST_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastPostAt = Date.now();
  try {
    return await httpsPostOnce(url, data, timeoutMs);
  } catch (err) {
    if (retries > 0) return httpsPost(url, data, retries - 1, timeoutMs);
    throw err;
  }
}

function httpsPostMultipartOnce(url, fields, filePath, fileFieldName, timeoutMs) {
  return new Promise((resolve, reject) => {
    let fileBuffer;
    try {
      fileBuffer = fs.readFileSync(filePath);
    } catch (err) {
      return reject(new Error('Fichier introuvable'));
    }
    const boundary = '----OdalLauncher' + crypto.randomBytes(16).toString('hex');
    const fileName = path.basename(filePath);
    const parts = [];
    for (const [key, value] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`));
    }
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileFieldName}"; filename="${fileName}"\r\nContent-Type: image/png\r\n\r\n`));
    parts.push(fileBuffer);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    const body = Buffer.concat(parts);

    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length,
        'User-Agent': USER_AGENT
      }
    }, (res) => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch (e) { reject(new Error('Réponse invalide')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Le serveur ne répond pas (timeout)')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function httpsPostMultipart(url, fields, filePath, fileFieldName, retries = 1, timeoutMs = 20000) {
  const wait = lastPostAt + MIN_POST_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastPostAt = Date.now();
  try {
    return await httpsPostMultipartOnce(url, fields, filePath, fileFieldName, timeoutMs);
  } catch (err) {
    if (retries > 0) return httpsPostMultipart(url, fields, filePath, fileFieldName, retries - 1, timeoutMs);
    throw err;
  }
}
