# CROF — Club Robotique Fourcade

## Configuration de la liste des membres

La connexion et la création de compte utilisent uniquement un **pseudo** et un **mot de passe** dans l'interface. Supabase Auth conserve en interne un identifiant e-mail technique non distribuable (`@login.crof.invalid`) ; aucune adresse e-mail personnelle n'est demandée aux membres. Les comptes sont affichés dans la rubrique **Membres** de la barre latérale, avec mise à jour en temps réel.

### À faire une seule fois dans Supabase

1. Ouvrir le projet Supabase associé au site.
2. Aller dans **SQL Editor**.
3. Copier et exécuter le contenu de `supabase/profiles.sql`.
4. Dans **Authentication → URL Configuration**, vérifier que l'URL du site et les URL de redirection autorisées contiennent l'adresse de déploiement du site ainsi que `/login.html` si nécessaire.
5. Dans **Authentication → Providers → Email**, désactiver **Confirm email** : les comptes utilisent un identifiant interne et ne peuvent pas recevoir de lien de confirmation.

Le script SQL crée la table publique `profiles`, protège les accès avec RLS, crée automatiquement un profil à chaque inscription, migre les comptes Auth déjà présents vers leur identifiant technique basé sur le pseudo et active les événements Realtime. Exécuter à nouveau le script après la mise à jour pour appliquer la migration des comptes existants.

### Règles appliquées

- Pseudo obligatoire de 3 à 24 caractères.
- Mot de passe d'au moins 8 caractères.
- Les pseudos sont uniques.
- La liste des pseudos est lisible pour alimenter la rubrique Membres.
- Un membre ne peut modifier que son propre profil.
- La suppression d'un utilisateur Auth supprime automatiquement son profil grâce à la clé étrangère `ON DELETE CASCADE`.
- Ne jamais placer une clé `service_role` dans le code du site.

### Gérer les admins depuis le site

Une fois connecté en admin (bouton 🔒 Administration), une rubrique **Gérer les admins** permet de nommer ou de retirer un admin parmi les membres, sans passer par Supabase. Pour l'activer :

1. Ouvrir le projet Supabase associé au site.
2. Aller dans **SQL Editor**.
3. Copier et exécuter le contenu de `supabase/manage-admins.sql`.

Un membre ne peut être nommé admin que s'il possède un profil (il doit s'être connecté au moins une fois), et le dernier admin restant ne peut pas être retiré.

### Important pour la suppression d'un compte

La suppression d'un compte Auth doit être effectuée côté serveur (ou depuis le tableau de bord Supabase), jamais avec une clé privilégiée dans le navigateur. Quand un compte est supprimé de Supabase Auth, son profil disparaît automatiquement de la liste des membres.


## Structure du code

| Fichier | Rôle |
|---|---|
| `index.html` / `login.html` | Pages du site |
| `styles.css` | Styles + thèmes (`violet` « Soleil », `blue`, `light`) |
| `app-shared.js` | Client Supabase, fonctions cloud, annuaire des membres |
| `app-boot.js` | Démarrage : chargement cloud au DOMContentLoaded |
| `app-core.js` | Sauvegarde des posts, profil, orthographe automatique, état global, likes |
| `app-admin.js` | Fichiers joints, page membre, droits admin (promouvoir/rétrograder/supprimer) |
| `app-cards.js` | Cartes d'articles, éditeur de brouillon, aperçu |
| `app-sidebar.js` | Étoiles, sidebar, barre de tags, visionneuse photo |
| `app-feed.js` | Événements du fil, likes/partage, rendu du fil, réglages |
| `app-ui.js` | Bloc UI (admin, créer une annonce, publication, assistant IA, PDF, thèmes) |

**Ordre de chargement important** : `app-shared.js` → `app-boot.js` → `app-core.js` → `app-admin.js` → `app-cards.js` → `app-sidebar.js` → `app-feed.js` → `app-ui.js` (défini dans `index.html`).

## Tests

```bash
npm install   # une seule fois (installe jsdom)
npm test      # vérifications statiques + smoke test rendu + tests unitaires
```

La CI GitHub Actions (`Vérifications du site`) exécute `node scripts/check.js` puis `npm test` à chaque PR et push sur `main`.

- `scripts/check.js` : syntaxe des modules et scripts inline, IDs dupliqués, cache-busting, équilibre CSS, scan de secrets.
- `tests/smoke.js` : charge `index.html` dans jsdom avec les 8 modules et vérifie que le rendu ne casse pas.
- `tests/unit/` : tests ciblés (anti-collage PDF, texte invisible, photos IA, taille des textes IA).

## Cache-busting

Après toute modification de `app-*.js` ou `styles.css`, incrémenter la version dans `index.html`
(ex. `?v=20261214-54` → `-55`, même version pour tous les modules, une version indépendante pour la CSS),
puis rappeler aux utilisateurs : **Ctrl+Maj+R**.
