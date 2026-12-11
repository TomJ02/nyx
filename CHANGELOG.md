# Historique des versions

## 1.3.2
- Moins de fausses alertes antivirus : les scripts PowerShell sont désormais des fichiers lisibles lancés tels quels (`resources\probes`), sans commande encodée ni copie dans le dossier temporaire.
- Les réparations qui demandent les droits d'administrateur affichent une fenêtre PowerShell réduite dans la barre des tâches pendant qu'elles tournent.
- Chaque construction est analysée par Microsoft Defender sur GitHub Actions.

## 1.3.1
- Le logiciel s'appelle désormais **Nyx**. Reprise automatique des données enregistrées sous l'ancien nom « Nyx Diagnostic ».
- Publication du code source sous licence MIT, construction automatique de la version Windows par GitHub Actions.

## 1.3.0
- Onglet **Réparer** : 11 réparations en un clic (fichiers de Windows, Windows Update, mode Équilibré, Explorateur, vérification et réparation de disque, nettoyage, connexion Internet, réinitialisation du réseau, son, périphériques en erreur), avec bilan avant/après.
- Bouton « Réparer » directement sur les problèmes concernés.
- Nouveaux problèmes détectés : mises à jour Windows en échec, mode économie d'énergie actif.
- Réparations effectuées reprises dans le rapport.

## 1.2.0
- Onglet **Tests** : test de chauffe du processeur sur 2 minutes, test de vitesse des disques avec DiskSpd (téléchargé chez Microsoft à la demande).
- Résultats des tests repris dans le diagnostic du refroidissement et des disques.

## 1.1
- Onglet **Goulot d'étranglement** : mesure pendant l'utilisation, entonnoir, chronologie, recommandations adaptées à la plateforme.
- RAM bridée (XMP, EXPO, DOCP non activé).
- Lettres des partitions sur les disques, lecteurs amovibles et réseau.
- Correction d'un faux « système de fichiers endommagé » après une réparation réussie.

## 1.0
- Première version : schéma interactif du PC, problèmes en modes Débutant et Expert, journaux Windows, capteurs, processus, rapport HTML, mode démo.
