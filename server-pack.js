const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ensurePackInOptions } = require('./resource-packs');

/**
 * Le pack de ressources d'Odal, livre par le launcher (22/11/2026).
 *
 * Avant, c'etait le serveur (Nexo) qui imposait son pack a la connexion : le jeu le gardait
 * en cache, mais devait quand meme reconstruire tous ses atlas et modeles a chaque
 * connexion, soit 30 a 35 secondes de « Chargement du pack de ressources » (mesure sur le
 * journal client). Un pack present dans resourcepacks/ et actif dans options.txt est, lui,
 * charge pendant l'ecran de demarrage du jeu, fondu dans le chargement initial : la
 * connexion au serveur devient immediate.
 *
 * Le site publie `updates/pack.json` ({ name, url, sha256, size }) et le zip a cote, sous un
 * nom qui porte son empreinte (`odal-pack-<sha8>.zip`) pour ne jamais retomber sur une
 * copie en cache. Localement le fichier garde toujours le meme nom, pour que la ligne
 * d'options.txt reste valable d'une version a l'autre. Outil cote serveur :
 * `E:\Odal minecraft\tools\deploy_pack_site.py` apres chaque regeneration du pack Nexo.
 */
const PACK_INFO_URL = 'https://odalmc.fr/updates/pack.json';
const LOCAL_NAME = 'odal-pack.zip';
const OPTIONS_ID = `file/${LOCAL_NAME}`;

function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

/**
 * @param gameDir dossier du jeu (.odalpaper)
 * @param deps { httpsGet(url, retries, timeoutMs), download(url, dest, onProgress),
 *               status(texte), log(texte), bundledPackIds: [] }
 * @returns { updated: boolean, sha256: string|null }
 */
async function ensureServerPack(gameDir, deps) {
  const packsDir = path.join(gameDir, 'resourcepacks');
  fs.mkdirSync(packsDir, { recursive: true });
  const dest = path.join(packsDir, LOCAL_NAME);
  const log = deps.log || (() => {});

  let info = null;
  try {
    info = JSON.parse(await deps.httpsGet(PACK_INFO_URL, 1, 10000));
    if (!info || !/^[0-9a-f]{64}$/i.test(String(info.sha256 || '')) || !/^https:\/\//.test(String(info.url || ''))) {
      throw new Error('pack.json invalide');
    }
  } catch (err) {
    // Site injoignable : on joue avec le pack deja en place s'il y en a un. Sans pack du
    // tout, le joueur verrait un monde sans textures : on prefere l'arreter clairement.
    log(`pack : pack.json illisible (${err && err.message})`);
    if (fs.existsSync(dest)) {
      ensurePackInOptions(gameDir, OPTIONS_ID, deps.bundledPackIds || []);
      return { updated: false, sha256: null };
    }
    throw new Error("Le pack de ressources d'Odal n'a pas pu être récupéré (site injoignable). Réessaie dans un instant.");
  }

  const voulu = String(info.sha256).toLowerCase();
  let updated = false;
  if (!fs.existsSync(dest) || sha256Of(dest) !== voulu) {
    const part = dest + '.part';
    if (deps.status) deps.status("Téléchargement du pack de ressources d'Odal...");
    let dernier = -1;
    await deps.download(info.url, part, (fraction) => {
      const pct = Math.round(fraction * 100);
      if (pct !== dernier && deps.status) {
        dernier = pct;
        deps.status(`Téléchargement du pack de ressources d'Odal : ${pct} %`);
      }
    });
    const obtenu = sha256Of(part);
    if (obtenu !== voulu) {
      try { fs.unlinkSync(part); } catch (e) { /* rien */ }
      throw new Error("Le pack de ressources d'Odal téléchargé est corrompu (empreinte différente). Réessaie.");
    }
    try {
      fs.renameSync(part, dest);
    } catch (err) {
      if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
        throw new Error('Ferme le Minecraft déjà ouvert puis relance : le pack de ressources est utilisé par le jeu en cours.');
      }
      throw err;
    }
    updated = true;
    log(`pack : ${info.name || LOCAL_NAME} installe (${voulu.slice(0, 8)})`);
  }

  ensurePackInOptions(gameDir, OPTIONS_ID, deps.bundledPackIds || []);
  return { updated, sha256: voulu };
}

module.exports = { ensureServerPack, PACK_INFO_URL, LOCAL_NAME, OPTIONS_ID };
