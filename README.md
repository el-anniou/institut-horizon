# Institut Horizon

Site professionnel fictif pour un centre de formation à Antananarivo. Frontend React/TypeScript/Vite/Tailwind, Cloudflare Pages Functions et D1.

## Installation

Prérequis : Node.js 20+, compte Cloudflare.

```powershell
npm install
npm run db:migrate:local
npm run build
npm run pages:dev
```

Frontend seul : `npm run dev`.

## Base de données

```powershell
npm run db:create
npm run db:migrate
npm run db:seed
```

Copiez le `database_id` affiché par Wrangler dans `wrangler.toml`.

## Secrets administrateur

Dans Cloudflare Pages, configurez :

- `ADMIN_EMAIL`
- `ADMIN_PASSWORD_PBKDF2` au format `100000:saltHex:hashHex`
- `SESSION_SECRET` (32 caractères minimum)

Pour le développement local, créez `.dev.vars` avec les mêmes valeurs.

Générez le hash :

```powershell
node -e "const c=require('crypto');const s=c.randomBytes(16).toString('hex');c.pbkdf2(process.argv[1],Buffer.from(s,'hex'),100000,32,'sha256',(e,d)=>console.log('100000:'+s+':'+d.toString('hex'))) 'VotreMotDePasse'"
```

Aucun mot de passe n'est stocké en clair dans le dépôt ou dans D1.

## Tests et build

```powershell
npm test
npm run lint
npm run build
```

Le dossier de production est `dist/`.

## Déploiement

1. Poussez le projet sur GitHub.
2. Créez un projet Cloudflare Pages lié au dépôt.
3. Build command : `npm run build`
4. Build output directory : `dist`
5. Liaison D1 : binding `DB`
6. Ajoutez les trois secrets ci-dessus.
7. Appliquez les migrations distantes avec Wrangler.
8. Déployez avec `npm run deploy` ou depuis GitHub.

## API

- `GET /api/courses`
- `GET /api/courses/:slug`
- `POST /api/applications`
- `POST /api/contact`
- `POST /api/admin/login`
- `POST /api/admin/logout`
- `GET /api/admin/me`
- `GET /api/admin/applications`
- `PATCH /api/admin/applications/:id`
- `DELETE /api/admin/applications/:id`
- `GET /api/admin/messages`
- `POST /api/admin/courses`
- `PUT /api/admin/courses/:id`
- `DELETE /api/admin/courses/:id`

Toutes les opérations administratives exigent une session authentifiée côté serveur.

## Limites

- Les quotas gratuits Cloudflare D1/Pages s’appliquent.
- La limitation locale des soumissions est en mémoire par instance. Pour un fort trafic, ajoutez Durable Objects ou Cloudflare Rate Limiting.
- Les coordonnées, témoignages et données initiales sont fictifs.
- Aucun paiement en ligne n’est demandé.
"# institut-horizon" 
"# institut-horizon" 
