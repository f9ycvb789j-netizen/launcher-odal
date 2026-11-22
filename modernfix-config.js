const fs = require('fs');
const path = require('path');

/**
 * ModernFix (fork mVUS, seul build Fabric 1.21.11) : on active « dynamic resources ».
 *
 * Par defaut, Minecraft compile TOUS les modeles d'objets au chargement d'un pack. Le pack
 * d'Odal en porte des milliers (ModelEngine, Nexo) : avec le pack du serveur, le rechargement
 * dure 30 a 35 s a chaque connexion (mesure le 22/11/2026, contre 1 a 4 s sans). Avec
 * dynamic_resources, un modele n'est compile qu'au moment ou il est affiche.
 *
 * ModernFix ecrit lui-meme `config/modernfix-mixins.properties` au premier lancement (cle
 * a `false`). On pose la cle a `true` a chaque lancement, en gardant le reste du fichier :
 * le joueur n'a aucune raison de la remettre a false, et la remettre a chaque fois protege
 * d'une regeneration du fichier par le mod.
 */
const CLE = 'mixin.perf.dynamic_resources';

function ensureModernFixConfig(gameDir) {
  const configDir = path.join(gameDir, 'config');
  const configFile = path.join(configDir, 'modernfix-mixins.properties');
  try {
    fs.mkdirSync(configDir, { recursive: true });
    let contenu = '';
    try {
      contenu = fs.readFileSync(configFile, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const ligne = `${CLE}=true`;
    const regex = new RegExp(`^${CLE.replace(/\./g, '\.')}\s*=.*$`, 'm');
    let nouveau;
    if (regex.test(contenu)) {
      nouveau = contenu.replace(regex, ligne);
    } else {
      nouveau = (contenu.length && !contenu.endsWith('\n') ? contenu + '\n' : contenu)
        + '# Odal : modeles compiles a la demande, le pack du serveur se charge bien plus vite.\n'
        + ligne + '\n';
    }
    if (nouveau !== contenu) fs.writeFileSync(configFile, nouveau, 'utf8');
    return true;
  } catch (err) {
    console.warn('[modernfix] configuration non ecrite :', err.message);
    return false;
  }
}

module.exports = { ensureModernFixConfig };
