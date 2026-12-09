# Djassa Live — installateurs Android, iPhone, Windows et Mac

Ce dossier contient l'application et tout ce qu'il faut pour fabriquer les installateurs automatiquement sur GitHub (gratuit).

## Contenu

| Dossier / fichier | Rôle |
|---|---|
| `www/index.html` | L'application Djassa Live |
| `www/telecharger.html` | Page de téléchargement du site (boutons APK, iPhone, Windows, Mac) |
| `www/manifest.webmanifest`, `www/sw.js`, `www/icons/` | Installation sur iPhone / navigateur et mode hors-ligne |
| `electron/main.js` | Version bureau Windows et Mac |
| `capacitor.config.json` | Version Android et iPhone |
| `.github/workflows/build.yml` | Fabrique les 4 installateurs automatiquement |
| `vercel.json` | Mise en ligne du site sur Vercel |

## Étape 1 — Mettre le projet sur GitHub

1. Créez un dépôt sur github.com, par exemple `djassa-live`.
2. Envoyez tout le contenu de ce dossier dedans (glisser-déposer sur la page du dépôt ou `git push`).
   Vérifiez que le dossier caché `.github` est bien envoyé.

## Étape 2 — Fabriquer les installateurs

Dans le dépôt : **Releases → Draft a new release → Choose a tag** → tapez `v1.0.0` → **Publish release**.
Ou en ligne de commande : `git tag v1.0.0 && git push origin v1.0.0`.

Après 10 à 20 minutes, l'onglet **Actions** est vert et la release contient :

- `DjassaLive.apk` — Android
- `DjassaLive-Setup.exe` — Windows
- `DjassaLive.dmg` — Mac
- `DjassaLive-iOS-Xcode.zip` — projet iPhone à signer (voir plus bas)

Pour une nouvelle version : changez `version` dans `package.json`, puis publiez `v1.0.1`, etc.

## Étape 3 — Page de téléchargement

Déjà reliée au dépôt `gorane675-ship-it/djassa-live` : les boutons pointent toujours vers la dernière version publiée.

## Étape 4 — Mettre le site en ligne (Vercel)

Sur vercel.com : **Add New → Project → importez le dépôt GitHub → Deploy**.
- `https://votre-site.vercel.app/` → l'application web
- `https://votre-site.vercel.app/telecharger.html` → la page de téléchargement

## iPhone : ce qu'il faut savoir

Apple n'autorise pas l'installation d'un fichier comme un APK.
- **Dès maintenant** : les utilisateurs installent depuis Safari (Partager → Sur l'écran d'accueil). La page de téléchargement l'explique.
- **Pour l'App Store** : il faut un compte Apple Developer (99 $ par an) et un Mac avec Xcode. Ouvrez `ios/App/App.xcodeproj` (dans le zip iOS), choisissez votre équipe dans « Signing », puis Product → Archive → envoyer vers App Store / TestFlight.

## Avertissements normaux

- **Android** : l'APK est signé avec une clé de test ; il s'installe en autorisant les « applis inconnues ». Pour le Google Play Store, il faudra une clé de signature de publication.
- **Windows** : SmartScreen peut prévenir car l'installateur n'est pas signé (« Exécuter quand même »). Un certificat de signature de code supprime l'avertissement.
- **Mac** : la première fois, clic droit → Ouvrir. Une signature Apple Developer supprime l'avertissement.

## Tester sur un ordinateur (facultatif)

```bash
npm install
npm start            # ouvre la version bureau
npm run dist:win     # fabrique l'exe (sur Windows)
npm run dist:mac     # fabrique le dmg (sur Mac)
```

## Administration serveur (démo, payant, thèmes, mises à jour, Claude, paiements)

Console : `https://votre-site.vercel.app/admin.html`

| Fonction | Où |
|---|---|
| Utilisateurs : démo (durée réglable, renouvelable ou non), passage payant, suspension | Utilisateurs, Démo et tarifs |
| Onglets (nom, ordre, affichage), fonctions activables, disposition de l'accueil, textes | Onglets, options, textes |
| Thèmes : couleurs, polices, arrondis, clair/sombre, thèmes prêts, aperçu en direct | Apparence et thèmes |
| Mises à jour poussées sur tous les téléphones + fenêtre d'aide « Nouveautés » | Mises à jour |
| Catalogue des commerces et produits | Catalogue |
| Paiements Orange Money, MTN MoMo, Moov Money, Wave, carte (via CinetPay) | Paiements |
| Commande Claude activable / désactivable | Commande Claude |
| Second administrateur (relais après 7 jours d'inactivité) | Administrateurs |
| Journal de toutes les actions | Journal |

### Mise en service (une seule fois)

1. **Supabase** : créez un projet, ouvrez *SQL Editor*, collez `supabase/schema.sql`, cliquez *Run*.
   Dans *Project Settings → API*, notez l'URL du projet et la clé `service_role`.
2. **Vercel → Settings → Environment Variables**, ajoutez :

| Nom | Valeur |
|---|---|
| `SUPABASE_URL` | URL du projet Supabase |
| `SUPABASE_SERVICE_KEY` | clé `service_role` (secrète, jamais dans l'application) |
| `ADMIN_TOKEN_SECRET` | une longue phrase aléatoire (40 caractères ou plus) |
| `ADMIN_SETUP_CODE` | un code à vous, pour créer l'administrateur général |
| `SITE_URL` | adresse du site, ex. `https://djassa-live.vercel.app` |
| `CINETPAY_APIKEY`, `CINETPAY_SITE_ID` | compte marchand CinetPay (Orange, MTN, Moov, Wave, carte) |
| `CINETPAY_SECRET_KEY` | recommandé : clé secrète CinetPay, pour vérifier la signature des notifications de paiement |
| `ANTHROPIC_API_KEY` | facultatif : commande Claude |
| `CRON_SECRET` | facultatif : protège la vérification quotidienne |
| `RESEND_API_KEY`, `ALERT_FROM` | facultatif : alertes e-mail (inactivité, relais du second admin) |
| `ALERT_PHONE`, `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM` | facultatif : les mêmes alertes par SMS |

3. Vercel → *Deployments* → *Redeploy*.
4. Ouvrez `/admin.html` : entrez le code `ADMIN_SETUP_CODE`, votre identifiant et un mot de passe (10 caractères minimum). Vous êtes l'administrateur général.
5. Dans *Administrateurs*, ajoutez le second administrateur et donnez-lui son mot de passe.

### Règles appliquées par le serveur

- Le serveur fait foi sur la démo et l'abonnement : changer l'heure du téléphone ne change rien. Hors ligne, le dernier statut connu reste valable 72 h.
- Un paiement n'active l'abonnement qu'une fois, même si l'opérateur notifie deux fois ; chaque notification est revérifiée auprès de CinetPay.
- Le second administrateur ne peut se connecter qu'après 7 jours sans activité de l'administrateur général ; alerte e-mail au 6e jour et au moment du relais ; tout est journalisé.
- Mots de passe hachés (scrypt avec sel), jamais stockés en clair ; sessions signées valables 12 h.
- Claude n'a accès qu'à des actions précises (résumé des encaissements, détail ou revérification d'un paiement, création d'un lien de paiement, anomalies, recherche d'utilisateur, renouvellement de démo), jamais aux clés ni à la base directement, seulement si l'interrupteur est activé, et pour le second administrateur seulement si vous l'autorisez.
- Un paiement réussi peut être marqué « remboursé » depuis la console : les jours payés correspondants sont retirés.
- Hors ligne, les actions faites dans l'application (ouvertures, commandes) sont gardées et envoyées au serveur au retour du réseau : voir « Activité des utilisateurs ».
- Mises à jour : automatiques, ou « validées » (l'utilisateur appuie sur « Mettre à jour »), au choix dans la console.

### Mises à jour automatiques

Les applications Android, iPhone, Windows et Mac chargent l'application depuis le site (`https://djassa-live.vercel.app`) : tout ce que vous publiez depuis la console ou sur GitHub arrive sur les téléphones sans réinstallation. Hors ligne, la dernière version mise en cache (ou celle de l'installateur sur ordinateur) s'ouvre.
Si l'adresse Vercel est différente, changez-la dans `capacitor.config.json` et `electron/main.js`, puis publiez une nouvelle version des installateurs.

## Version 1.2 : Neon, équipe d'administration, application Djassa Admin, Gemini

### Base de données Neon (recommandée)
Vercel → projet **djassa-live** → onglet **Storage** → **Create Database** → **Neon** → **Connect**.
Vercel ajoute tout seul `DATABASE_URL` au projet : aucune clé à recopier. Les tables se créent toutes seules au premier appel.
(Supabase reste possible avec `SUPABASE_URL` et `SUPABASE_SERVICE_KEY`.)

### Premier administrateur
1. Ouvrez `https://djassa-live.vercel.app/admin.html`.
2. Code d'installation : soit la variable `ADMIN_SETUP_CODE` que vous avez définie sur Vercel, soit le code écrit dans Vercel → **Logs** (ligne « code d'installation de l'administrateur général »).
3. Choisissez votre identifiant et votre mot de passe (10 caractères minimum).

### Équipe : une personne par gestion administrative
Menu **Équipe** (administrateur général) : ajoutez des membres et cochez leurs domaines : utilisateurs, paiements, apparence, onglets et textes, démo et tarifs, mises à jour, catalogue, commande IA, activité, journal.
Chaque membre ne voit que ses menus ; le serveur vérifie les droits à chaque action ; vous pouvez désactiver ou supprimer un membre à tout moment. Vous pouvez aussi tout gérer seul.

### Application Djassa Admin (séparée)
- Reste connectée en permanence (session de 30 jours renouvelée automatiquement), fil « En direct » toutes les 15 secondes, notifications.
- Installateurs `DjassaAdmin.apk`, `DjassaAdmin-Setup.exe`, `DjassaAdmin.dmg` fabriqués avec chaque version ; sur iPhone et ordinateur, elle s'installe aussi depuis le navigateur.

### Commande IA : Claude et Gemini
- `ANTHROPIC_API_KEY` pour Claude, `GEMINI_API_KEY` pour Gemini (Google AI Studio).
- Dans la console : automatique (Claude, puis Gemini si Claude ne répond pas), Claude seul ou Gemini seul.
