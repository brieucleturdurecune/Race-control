# RACE CONTROL V3 — sécurité Firebase (état et migration)

## État vérifié

- Projet RTDB : `race-control-f818a`, région `europe-west1`.
- URL RTDB : `https://race-control-f818a-default-rtdb.europe-west1.firebasedatabase.app`.
- Le code actuel est un client HTML/JavaScript sans serveur de confiance.
- L'ancien chemin `/rooms/{room}` contient au même endroit les classements, participants, positions GPS, chat, SOS, membres et demandes d'inscription.
- Une lecture HTTP non authentifiée de `/rooms.json` a précédemment renvoyé des données de course et des coordonnées GPS. L'ancienne règle `.read: true` exposait donc effectivement des positions.
- L'ancienne règle `.write: true` autorisait aussi des écritures sans authentification.
- Le verrouillage d'urgence bloque actuellement la lecture et l'écriture sous `/rooms`. Tant qu'il reste publié, les fonctions distantes ne peuvent pas fonctionner : c'est volontaire et préférable à une réouverture publique des données privées.

## Règles d'urgence temporaires

Ces règles sont une barrière temporaire, pas la configuration finale :

```json
{
  "rules": {
    "rooms": {
      ".read": false,
      ".write": false
    },
    "users": {
      "$uid": {
        ".read": "auth != null && auth.uid === $uid",
        ".write": "auth != null && auth.uid === $uid"
      }
    }
  }
}
```

Ne pas remettre `.read: true` ou `.write: true` sur `rooms`.

## Contraintes fonctionnelles

- Firebase Spark uniquement ; ne pas activer Blaze et ne pas ajouter de Cloud Functions, serveur payant ou service externe payant.
- Aucun compte e-mail/mot de passe obligatoire pour organisateurs, chronométreurs, coureurs ou spectateurs.
- Authentification Firebase anonyme pour les appareils qui doivent lire/écrire des données privées. Elle fournit un UID et un ID token, mais ne donne pas automatiquement accès à une course.
- Les comptes e-mail/mot de passe existants restent facultatifs.
- Les spectateurs non connectés ne lisent que des résultats explicitement publiés et expurgés.
- Les positions GPS, SOS, conversations, demandes d'adhésion, profils, coordonnées et données personnelles ne sont jamais publiés dans le catalogue public.
- Conserver chronométrage, passages, participants, catégories, GPX, carte, GPS, chat, SOS, demandes d'accès, exports, inscriptions et profils.

## Architecture cible

Séparer données privées et résultats publics :

```text
rooms/{roomId}/
  meta/ownerUid, createdAt, schemaVersion
  ev/                 # événements et paramètres privés
  p/                  # participants et passages privés
  members/{uid}/      # statut et permissions accordées par le créateur
  loc/{participantId}/# dernière position GPS
  chat/{messageId}/
  sos/{alertId}/
  reg/{registrationId}/

publicRooms/{roomId}/
  title
  updatedAt
  events
  rankings             # projection expurgée, sans GPS ni données privées

joinRequests/{roomId}/{uid}/
  name
  createdAt
  status

users/{uid}/           # profil personnel uniquement
```

### Autorisations à implémenter

1. Un organisateur crée la salle avec `meta.ownerUid = auth.uid`. Cette valeur est immuable.
2. Un membre n'est autorisé qu'après validation explicite du propriétaire dans `members/{uid}`. Le code local `dev()` ne doit plus servir d'identité de sécurité : utiliser l'UID Firebase.
3. Les lectures/écritures de `ev`, `p`, `loc`, `chat`, `sos` et `reg` sont protégées séparément selon le rôle et les permissions.
4. Un coureur ne publie que sa propre position, après association fiable entre son UID et son identifiant participant.
5. Les spectateurs ont accès en lecture seule à `publicRooms`, jamais à `rooms`, `loc`, `chat`, `sos`, `reg`, `members` ou aux profils d'autrui.
6. La publication publique est une projection explicite de champs autorisés ; ne jamais recopier un objet `room` complet.
7. Les demandes d'accès sont écrites sous l'UID authentifié. Seul le propriétaire peut les lire et les accepter/refuser.
8. Les permissions côté JavaScript ne suffisent pas : les règles RTDB les font respecter côté serveur.

## Points du code à migrer (index.html)

Le fichier contient plusieurs redéfinitions qui rendent les corrections partielles inopérantes. Il faut traiter les dernières définitions effectives.

- `pushRemote()` / `pullRemote()` : synchronisation globale de `/rooms/{room}`, actuellement sans ID token.
- `pullPublicCatalog()` : lecture globale de `/rooms.json`, à remplacer par `/publicRooms.json`.
- `syncKey()` : synchronisation différentielle de `ev` et `p`, à authentifier et limiter à la salle autorisée.
- `startShare()`, `gpsSend()`, `stopShare()` : écritures GPS directes, à authentifier et à restreindre au participant concerné.
- `send()`, `askJoin()`, `patchMem()`, `answer()`, SOS : opérations RTDB directes à authentifier et autoriser par UID.
- `sendReg()` et les profils : garder le profil sous `users/{uid}` et protéger les demandes d'inscription.
- La création initialise `meta.ownerUid`; la connexion obtient/renouvelle un ID token anonyme ou issu du compte facultatif.

## Pourquoi la bascule des règles n'est pas encore sûre

Le JavaScript actuel ne met pas encore en place de façon cohérente l'identité UID, la validation des membres et le catalogue public expurgé. Des règles permissives pour « faire remarcher » le site réexposeraient les positions. Des règles finales avant migration du code rendraient plusieurs fonctions inopérantes. Code et règles doivent être livrés et testés ensemble.

## Tests obligatoires avant réouverture

Utiliser deux comptes/appareils anonymes distincts et les tests de règles Firebase (ou l'émulateur RTDB).

| Scénario | Résultat attendu |
|---|---|
| Visiteur sans connexion lit `/publicRooms/{id}` | Autorisé, uniquement données publiées |
| Visiteur sans connexion lit `/rooms/{id}` | Refusé |
| Visiteur sans connexion lit `/rooms/{id}/loc` | Refusé |
| UID inconnu lit une salle privée | Refusé |
| UID inconnu écrit dans `p`, `loc`, `chat` ou `sos` | Refusé |
| Propriétaire lit/écrit sa salle | Autorisé |
| Chronométreur accepté | Uniquement actions autorisées |
| Chronométreur refusé ou révoqué | Refusé immédiatement |
| Coureur écrit sa propre position | Autorisé selon l'association UID/participant |
| Coureur écrit la position d'un autre | Refusé |
| Spectateur écrit dans `publicRooms` | Refusé |
| UID B lit le profil de UID A | Refusé |

Tester aussi chronométrage, synchronisation hors ligne, GPX, SOS, chat, inscriptions et exports sur mobile.

## Décision de déploiement

**Ne pas fusionner ni réactiver les règles RTDB sur la seule base de ce document.** Ce fichier consigne l'audit et la cible technique ; il ne prétend pas que la migration du JavaScript ou les tests d'autorisation sont déjà réalisés. Garder le verrouillage d'urgence jusqu'à livraison d'un changement cohérent du code et des règles.

## Verrouillage d'urgence fourni dans le dépôt

Le fichier `database.rules.json` de cette branche contient un verrouillage immédiat : aucune lecture/écriture sur `rooms` (et aucun autre chemin non explicitement autorisé), avec accès privé à `users/{uid}` uniquement pour l'UID authentifié correspondant. Il protège les données en bloquant temporairement les fonctions cloud historiques ; il ne constitue pas encore les règles finales de fonctionnement multi-rôles.

**Action manuelle indispensable :** copier le contenu de `database.rules.json` dans Firebase Console → Realtime Database → Rules, puis publier. Le dépôt GitHub Pages ne peut pas publier les règles Firebase à votre place. Tant que cette action n'est pas faite, si les anciennes règles ouvertes sont toujours actives, les données restent exposées.

**État du code :** `index.html` n'a pas encore été migré vers le nouveau schéma privé/public. Ne pas fusionner cette branche et ne pas réactiver les règles permissives. La remise en service cloud nécessite ensuite la migration complète des appels REST et le jeu de tests décrit ci-dessus.
