# Nyx

**Nyx est un logiciel de diagnostic de PC pour Windows, pensé pour les débutants comme pour les experts.** Le PC est dessiné sous forme de schéma interactif : survolez un composant pour voir ses détails, cliquez pour ouvrir son diagnostic complet. Un composant qui pose problème est entouré en **orange**, un problème critique en **rouge**, et chaque problème est relié aux entrées des journaux Windows qui le prouvent.

![Vue d'ensemble de Nyx : le PC dessiné en schéma, avec la carte graphique survolée](docs/screenshots/survol.png)

- **Diagnostic complet** : processeur, refroidissement, mémoire (y compris la RAM bridée faute de profil XMP/EXPO), carte graphique, disques et partitions, alimentation, réseau, batterie, périphériques, Windows.
- **Goulot d'étranglement** mesuré pendant que vous jouez ou travaillez, pas calculé à partir des noms de composants.
- **Tests** : test de chauffe du processeur sur 2 minutes, test de vitesse des disques comparé à la vitesse annoncée par le fabricant.
- **Réparations en un clic**, avec bilan avant/après : fichiers de Windows, Windows Update, espace disque, réseau, son, périphériques en erreur…
- **Deux niveaux d'affichage** :
  - **Débutant** : explications en français simple, « C'est quoi ? », « Que faire ? » étape par étape, boutons qui ouvrent directement le bon outil Windows.
  - **Expert** : valeurs brutes, ID d'événements, attributs SMART, capteurs complets, commandes exactes (WinDbg, DISM, chkdsk, DDU…).
- **Rapport HTML** à envoyer à un technicien.
- **Mode démo** : trois PC simulés (bureau avec soucis, portable en difficulté, PC sain) pour découvrir Nyx sans rien toucher.

| Problèmes expliqués | Réparation en un clic |
|---|---|
| ![Onglet Problèmes](docs/screenshots/problemes.png) | ![Confirmation d'un nettoyage de disque](docs/screenshots/reparer-confirmation.png) |
| **Goulot d'étranglement** | **Test de chauffe** |
| ![Onglet Goulot d'étranglement](docs/screenshots/goulot.png) | ![Résultat d'un test de chauffe](docs/screenshots/test-chauffe.png) |

*Captures réalisées en mode démo : les PC montrés sont simulés.*

## Télécharger

Prenez la dernière version dans les [Releases](https://github.com/TomJ02/nyx/releases) : décompressez `Nyx-x.y.z-win.zip`, puis lancez `Nyx.exe`. Aucune installation n'est nécessaire.

L'exécutable n'est pas signé numériquement : Windows SmartScreen peut afficher « Windows a protégé votre ordinateur ». Cliquez alors sur *Informations complémentaires*, puis *Exécuter quand même*. Vous pouvez aussi construire Nyx vous-même à partir des sources (ci-dessous).

## Construire depuis les sources

Prérequis : [Node.js](https://nodejs.org) 20 ou plus récent.

```powershell
git clone https://github.com/TomJ02/nyx.git
cd nyx
npm install
npm start                # mesures réelles de ce PC
npm run demo             # PC simulé avec des problèmes (sans risque)
npm run dist             # construit dist\Nyx-<version>-win.zip
npm run dist:installer   # installateur NSIS (à lancer sous Windows)
```

`F12` ouvre les outils de développement. L'interface s'ouvre aussi dans un simple navigateur (`src/renderer/index.html`) : elle passe alors automatiquement en mode démo.

Publier une release sur GitHub (nouvelle étiquette `vX.Y.Z`) déclenche la construction de la version Windows sur GitHub Actions : le zip est joint automatiquement à la release. Les notes de chaque version sont rédigées dans `docs/notes-de-version/`, et l'historique complet est dans [CHANGELOG.md](CHANGELOG.md).

## Confidentialité

Nyx ne collecte rien et n'envoie rien : pas de compte, pas de statistiques d'utilisation. Les seules connexions réseau sont :

- le test d'accès à Internet (connexion TCP vers 1.1.1.1, 8.8.8.8 et 9.9.9.9 sur le port 443, et résolution DNS de www.microsoft.com) ;
- le téléchargement de DiskSpd depuis la page GitHub de Microsoft, seulement si vous lancez un test de vitesse des disques et l'acceptez ;
- la lecture de LibreHardwareMonitor sur votre propre PC (127.0.0.1:8085), s'il tourne.

Les mesures, tests et réparations sont enregistrés uniquement sur votre PC, dans `%APPDATA%\Nyx`.

## Pour des mesures complètes

| Mesure | Sans rien | En administrateur | Avec LibreHardwareMonitor |
|---|---|---|---|
| Charge CPU, RAM, disques, réseau, processus | ✓ | ✓ | ✓ |
| Journaux d'événements Système et Application | ✓ | ✓ | ✓ |
| Périphériques en erreur, pilotes, stabilité, Defender | ✓ | ✓ | ✓ |
| Température du processeur | — | approximative (zone ACPI) | exacte (par cœur) |
| Usure SSD, heures de fonctionnement, erreurs disque | — | ✓ | ✓ |
| Vitesse des ventilateurs, tensions, températures carte mère | — | — | ✓ |
| Température GPU NVIDIA | ✓ (via nvidia-smi) | ✓ | ✓ (toutes marques) |

- **Administrateur** : bouton « Relancer en administrateur » dans l'application.
- **LibreHardwareMonitor** : installez-le, puis cochez *Options, Remote Web Server, Run* (port 8085). Nyx le détecte tout seul, sans configuration.

## Ce que Nyx vérifie

| Composant | Contrôles |
|---|---|
| Processeur | Température (moyenne glissante 30 s, seuils 85/95 °C), saturation prolongée, bridage firmware (Kernel-Processor-Power 37), erreurs WHEA |
| Refroidissement | Chaleur anormale au repos (≥ 70 °C sous 15 % de charge), ventilateur à l'arrêt |
| Mémoire | Saturation (85/95 %), RAM bridée (profil XMP/EXPO/DOCP inactif, vitesse lue dans la référence des kits Corsair, G.Skill, Kingston, Crucial, TeamGroup, Patriot, ADATA), manque de mémoire (Resource-Exhaustion 2004), erreurs WHEA mémoire, barrettes dépareillées, capacité faible |
| Carte graphique | Température, plantages du pilote (Display 4101 / TDR), pilote absent (Basic Display), code d'erreur 43, pilote ancien |
| Disques | Prédiction de panne SMART, santé Windows, usure SSD, erreurs de lecture, température, espace libre, secteurs défectueux (disk 7), réinitialisations (129), réessais (153), NTFS (55/98) |
| Alimentation | Arrêts brutaux (Kernel-Power 41 et EventLog 6008 regroupés), corrélation avec les écrans bleus |
| Réseau | Connexion, accès Internet, DNS, latence, signal Wi-Fi, liaison limitée à 100 Mb/s, erreurs du pilote, conflit d'IP |
| Batterie | Usure (capacité actuelle et capacité d'origine), cycles, charge faible |
| Périphériques | Tous les périphériques en erreur du Gestionnaire de périphériques, avec le code expliqué |
| Système | Écrans bleus (codes BugCheck, minidumps), indice de stabilité, plantages d'applications, services en échec, antivirus, redémarrage en attente |

## Goulot d'étranglement (onglet du même nom)

Nyx ne compare pas deux noms de composants comme les calculateurs en ligne : il **mesure** pendant que vous jouez ou travaillez, puis dit quel composant freine les autres.

1. Ouvrez le jeu ou le logiciel, choisissez une durée (1 à 10 min) et cliquez sur « Démarrer la mesure ».
2. Retournez dans le jeu pendant le décompte de 10 s. `Ctrl+Alt+M` démarre ou arrête une mesure depuis le jeu ; une notification Windows prévient à la fin.
3. Chaque seconde est classée : carte graphique à fond, cœur principal du processeur saturé, tous les cœurs saturés, processeur ralenti par la chaleur ou par l'économie d'énergie, mémoire vidéo pleine, mémoire vive qui déborde sur le disque, disque saturé, ou rien de saturé (V-Sync, limite d'images).

Le résultat donne :
- **le verdict et sa part de temps** (« le processeur limite 77 % du temps »), avec un entonnoir où le composant le plus étroit ressort ;
- **le coût mesuré** : utilisation de la carte graphique pendant que le processeur limite, et le gain maximal d'images par seconde qu'un processeur plus rapide permettrait ;
- **des recommandations triées** : d'abord sans rien acheter (XMP, mode d'alimentation, programmes en arrière-plan, écran branché sur la carte mère, carte graphique dans le mauvais emplacement PCIe), puis les réglages du jeu, puis les achats, avec des pistes adaptées au socket de la carte mère ;
- **la courbe de la mesure** et la répartition sur les cœurs, qui rend visible un cœur principal saturé ;
- **la comparaison avant/après** avec la mesure précédente du même jeu (par exemple après avoir activé XMP).

Un **bilan de configuration** sans mesure signale aussi ce qui bride le PC en permanence : mémoire bridée ou en simple canal, capacité trop faible, Windows sur disque dur, mode économie d'énergie, portable sur batterie, pilote graphique manquant.

Sources des mesures : compteurs de performances Windows lus par leurs classes WMI (indépendantes de la langue de Windows), utilisation GPU par adaptateur et par processus (toutes marques), `nvidia-smi` pour les cartes NVIDIA (puissance, température, liaison PCIe). Les 12 dernières mesures sont gardées dans le dossier de données de l'application.

## Tests (onglet du même nom)

### Test de chauffe du processeur (2 min 40 s)

Nyx fait travailler tous les cœurs logiques à fond (calcul flottant, sans AVX) : 8 s de mesure au repos, 120 s de charge, 30 s de récupération. Chaque seconde : température, vitesse réelle du processeur (% de la fréquence de base), ventilateurs et consommation si LibreHardwareMonitor tourne.

- **Arrêt de sécurité** : la charge est coupée si le processeur reste à 98 °C deux secondes de suite.
- **Verdict** : refroidissement excellent ou efficace, processeur qui chauffe beaucoup, chaleur qui ralentit le processeur (throttling), ventilateurs qui n'accélèrent pas, arrêt de sécurité. Nyx distingue la baisse de vitesse due à la chaleur de celle due à la limite de puissance du fabricant (PL2 → PL1), et tient compte des processeurs conçus pour monter à 95 °C (Ryzen 7000/9000, Core i7/i9 13e et 14e génération K).
- Le dernier résultat apparaît dans les détails du refroidissement, et un résultat inquiétant devient un problème « À surveiller » pendant 30 jours.

Sans température lisible (Nyx sans droits administrateur et sans LibreHardwareMonitor), le test juge seulement la vitesse du processeur et le dit.

### Test de vitesse des disques (30 s par disque)

Nyx utilise **DiskSpd**, l'outil de mesure gratuit de Microsoft (le même moteur que CrystalDiskMark). Sa licence interdit de l'inclure dans Nyx : au premier test, l'application propose de le télécharger depuis la page officielle de Microsoft sur GitHub (quelques Mo, rangés dans le dossier de données de Nyx). Sa signature numérique Microsoft est vérifiée après le téléchargement et avant chaque test.

- Fichier de test de 1 Go, écrit puis relu sans passer par le cache de Windows : séquentiel 1 Mo (file d'attente 8) en écriture et en lecture, puis petits fichiers 4 Ko (file d'attente 1) en lecture et en écriture. Le fichier est toujours supprimé à la fin, même en cas d'annulation. Il faut 2,2 Go libres sur le lecteur testé.
- **Comparaison au fabricant** : une table de modèles courants (Samsung, WD, Crucial, Kingston, SK hynix, Lexar, Seagate, Corsair, Intel) donne la vitesse annoncée ; sinon Nyx compare à la plage normale du type de disque.
- **Branchements qui brident**, reconnus à leur vitesse plafond : USB 2.0, port SATA II, SSD PCIe 4.0 dans un emplacement M.2 en PCIe 3.0, emplacement M.2 à 2 voies.
- Le résultat apparaît dans les détails du disque ; un disque nettement trop lent devient un problème « À surveiller ».

Les 10 derniers tests de chauffe et les 30 dernières mesures de disque sont gardés dans `tests.json`, dans le dossier de données de l'application. Un test et une mesure du goulot d'étranglement ne peuvent pas tourner en même temps.

## Réparer (onglet du même nom)

Les réparations qu'un technicien tenterait en premier, en un clic. Avant chaque réparation, Nyx explique ce qui va se passer, ce qui sera effacé et combien de temps ça prend. Après, il refait l'analyse et indique quels problèmes ont disparu, lesquels se sont améliorés et lesquels restent.

| Réparation | Ce que fait Nyx | Proposée quand |
|---|---|---|
| Réparer les fichiers de Windows | DISM (`Repair-WindowsImage -RestoreHealth`) puis `sfc /scannow`, bilan lu dans CBS.log | Écrans bleus, plantages à répétition, Windows instable |
| Réparer Windows Update | Services arrêtés, `SoftwareDistribution` et `catroot2` renommés, services relancés | Mises à jour qui échouent en boucle |
| Repasser en mode Équilibré | `powercfg /setactive` du mode Équilibré | Mode Économie d'énergie actif |
| Relancer l'Explorateur | Redémarre la barre des tâches et le menu Démarrer | À la demande |
| Vérifier un disque | `Repair-Volume -Scan` (chkdsk /scan) sans rien modifier, chkdsk en lecture seule pour FAT32/exFAT | Système de fichiers endommagé, erreurs de lecture |
| Réparer un disque | Lecteur système : réparation programmée au redémarrage. Autres lecteurs : `Repair-Volume -SpotFix` puis nouvelle analyse | Après une vérification qui trouve des erreurs |
| Libérer de l'espace | Fichiers temporaires de plus de 24 h, fichiers des mises à jour installées ; rapports de plantage volumineux et corbeille sur demande. La place récupérable est affichée avant | Disque système presque plein |
| Relancer la connexion Internet | `ipconfig /flushdns`, `/release`, `/renew`, puis test Internet | Problème de DNS, pas d'accès à Internet, conflit d'adresse IP |
| Réinitialiser le réseau | `netsh winsock reset`, `netsh int ip reset` ; prévient si une adresse IP est réglée à la main | Quand la relance simple ne suffit pas |
| Relancer le son | Redémarre les services audio | À la demande |
| Périphérique en erreur | `pnputil /restart-device`, `/enable-device` (désactivé) ou `/scan-devices` (sans pilote) | Périphérique en erreur dans le Gestionnaire de périphériques |

Garde-fous :
- **Autorisation Windows** : les réparations qui touchent au système demandent l'accord de Windows (fenêtre « Oui / Non »). Si vous refusez, rien n'est modifié.
- **Point de restauration** proposé (coché par défaut) avant de réparer Windows Update et de réinitialiser le réseau.
- **Rien de personnel n'est supprimé** : le nettoyage ne touche ni aux documents, ni aux téléchargements, ignore les liens et jonctions, et laisse les fichiers récents. La corbeille et les rapports de plantage ne sont vidés que si vous les cochez. Les minidumps, utiles au diagnostic des écrans bleus, sont toujours gardés.
- **Rien n'est redémarré à chaud** sur les contrôleurs de disque ou les éléments système. Le PC ne redémarre jamais sans votre accord : Nyx propose un bouton quand c'est nécessaire.
- Les paramètres d'une réparation (lecteur, périphérique) sont vérifiés par le processus principal contre ce que Nyx voit réellement sur le PC. Les scripts PowerShell sont des fichiers lisibles livrés avec Nyx (`resources\probes`), lancés tels quels : rien n'est encodé ni copié dans le dossier temporaire. Pendant une réparation qui demande les droits d'administrateur, une fenêtre PowerShell réduite dans la barre des tâches montre qu'elle tourne. Les résultats sont lus par des codes indépendants de la langue de Windows.

L'historique des 50 dernières réparations est gardé dans `repairs.json` et repris dans le rapport.

## Journaux et rapport

Les journaux couvrent les 14 derniers jours. L'onglet **Journaux** permet de filtrer par composant, niveau et texte. Chaque problème renvoie aux entrées exactes qui le justifient. Le bouton **Rapport** enregistre une page HTML autonome, imprimable, à envoyer à un technicien, ou les données brutes en JSON.

## Architecture

```
src/
  main/
    main.js            Fenêtre Electron, planification (2 s / 10 s / 5 min), IPC, outils Windows
    preload.js         Pont sécurisé (contextIsolation + sandbox)
    collector.js       systeminformation + LibreHardwareMonitor + test Internet + journal Linux
    windows-probe.js   Lance la sonde PowerShell, droits admin, relance élevée
    perf-sampler.js    Mesure de performances seconde par seconde (Windows, nvidia-smi, démo)
    stress-test.js     Test de chauffe : charge sur tous les cœurs (worker threads), arrêt de sécurité
    disk-test.js       Test de vitesse : téléchargement et vérification de DiskSpd, mesures, nettoyage
    repairs.js         Réparations : élévation, suivi de progression
    powershell.js      Lancement des scripts PowerShell livrés avec Nyx
    probes/deep.ps1    Événements, disques, PnP, stabilité, Defender, alimentation, ACPI, minidumps
    probes/memory.ps1  Barrettes mémoire et emplacements
    probes/perf.ps1    Compteurs de performances pendant une mesure
    probes/repair.ps1  Les réparations en un clic
  shared/
    analyzer.js        Règles de diagnostic : composants, problèmes, journaux classés, score
    bottleneck.js      Goulot d'étranglement : classement par seconde, verdict, recommandations
    hwtests.js         Analyse des tests (chauffe, vitesse des disques), table des modèles de SSD
    repairs.js         Catalogue des réparations, cibles disponibles, lecture des résultats, démo
    demo-perf.js       Mesures simulées pour la démo
    engine.js          Pipeline + journal des changements détectés par Nyx
    demo.js            Trois PC simulés (bureau en difficulté, portable fatigué, PC sain)
    format.js          Formats français (Go, °C, durées…)
  renderer/
    index.html, styles.css
    js/schematic.js    Schéma SVG du PC
    js/app.js          Interface (vue d'ensemble, problèmes, journaux, capteurs, processus)
    js/perf.js         Onglet Goulot d'étranglement
    js/tests.js        Onglet Tests
    js/repairs.js      Onglet Réparer
    js/report.js       Rapport HTML
```

Les seuils sont regroupés dans `THRESHOLDS` en haut de `src/shared/analyzer.js`.
L'interface fonctionne aussi dans un navigateur, en mode démo : ouvrez `src/renderer/index.html?scenario=laptop`.

## Contribuer

Les signalements de bugs et les propositions sont les bienvenus dans les [Issues](https://github.com/TomJ02/nyx/issues). Pour un faux positif ou un problème mal détecté, joignez si possible le rapport HTML de Nyx (bouton Rapport) : il contient les mesures et les journaux qui ont mené au diagnostic.

Avant de proposer une modification, vérifiez-la en mode démo (`npm run demo`) dans les trois scénarios, en mode Débutant comme en mode Expert.

## Licence

Nyx est distribué sous licence [MIT](LICENSE).

Nyx n'inclut pas DiskSpd (Microsoft) ni LibreHardwareMonitor : le premier est téléchargé depuis Microsoft à la demande, le second reste un logiciel à installer séparément.
