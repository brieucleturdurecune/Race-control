# RACE CONTROL V3 — sécurité Firebase (état et migration)

## État vérifié

- Projet RTDB : `race-control-f818a`, région `europe-west1`.
- URL RTDB : `https://race-control-f818a-default-rtdb.europe-west1.firebasedatabase.app`.
- Le code actuel est un client HTML/JavaScript sans serveur de confiance.
- L'ancien chemin `/rooms/{room}` contenait au même endroit les classements, participants, positions GPS, chat, SOS, membres et demandes d'inscription.
- Une lecture HTTP non authentifiée de `/rooms.json` a précédemment renvoyé des données de course et des coordonnées GPS. L'ancienne règle `.read: true` exposait donc effectivement des positions.
- L'ancienne règle `.write: true` autorisait aussi des écritures sans authentification.
- Le verrouillage d'urgence confirmé par le propriétaire bloque actuellement la lecture et l'écriture sous `/rooms`. Tant qu'il reste publié, les fonctions distantes de l'application ne peuvent pas fonctionner : c'est volontaire et préférable à une réouverture publique des données privées.

## Règles d'urgence à conserver tant que la migration n'est pas terminée

Ces règles sont une barrière temporaire, pas la configuration finale de l'application :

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

Ne pas remettre `.read: true` ou `.write: true` sur `rooms`, même temporairement.

## Contraintes fonctionnelles à respecter

- Firebase Spark uniquement ; ne pas activer Blaze et ne pas ajouter de Cloud Functions, serveur payant ou service externe payant.
- Aucun compte e-mail/mot de passe obligatoire pour organisateurs, chronométreurs, coureurs ou spectateurs.
- Authentification Firebase anonyme pour les appareils qui doivent écrire ou lire des données privées. Elle fournit un UID et un ID token ; elle ne remplace pas une autorisation par course.
- Les comptes e-mail/mot de passe déjà présents restent facultatifs et doivent continuer à fonctionner.
- Les spectateurs non connectés ne doivent lire que des résultats explicitement publiés et expurgés.
- Les positions GPS, SOS, conversations, demandes d'adhésion, profils, coordonnées et données personnelles ne doivent jamais être publiés dans le catalogue public.
- Conserver les fonctions existantes : chronométrage, passages, participants, catégories, GPX, carte, GPS, chat, SOS, demandes d'accès, exports, inscriptions et profils.

## Architecture cible

Ne plus mélanger données privées et résultats publics.

```text
rooms/{roomId}/
  meta/
    ownerUid: "{Firebase UID du créateur}"
    createdAt: 0
    schemaVersion: 3
  ev/                 # courses et paramètres privés
  p/                  # participants et passages privés
  members/{uid}/      # statut et permissions accordées par le créateur
  loc/{participantId}/# dernière position GPS
  chat/{messageId}/
  sos/{alertId}/
  reg/{registrationId}/

publicRooms/{roomId}/
  title: "Nom de la course"
  updatedAt: 0
  events: [...]
  rankings: [...]     # liste expurgée, sans GPS ni données privées

joinRequests/{roomId}/{uid}/
  name: "Nom affiché"
  createdAt: 0
  status: "pending"

users/{uid}/           # profil personnel uniquement
```

### Règles d'autorisation à implémenter

1. Un organisateur crée la salle avec `meta.ownerUid = auth.uid`. Cette valeur devient immuable.
2. Un membre ne devient autorisé qu'après validation explicite du propriétaire dans `members/{uid}`. Le code d'appareil local `dev()` ne doit plus servir d'identité de sécurité ; utiliser exclusivement l'UID Firebase.
3. Les lectures/écritures de `ev`, `p`, `loc`, `chat`, `sos`, `reg` doivent être protégées séparément selon le rôle et les permissions, pas par une règle générale au niveau `rooms`.
4. Un coureur ne peut publier que sa propre position, après association fiable entre son UID et son identifiant participant. Il ne peut pas choisir arbitrairement un autre participant.
5. Les spectateurs ont accès en lecture seule à `publicRooms`. Aucun droit de lecture sur `rooms`, `loc`, `chat`, `sos`, `reg`, `members` ou `users` d'autrui.
6. La publication publique doit être une projection explicitement construite à partir des champs autorisés. Ne jamais recopier un objet `room` complet.
7. Les demandes d'accès sont écrites sous l'UID authentifié. Seul le propriétaire peut les lire et les accepter/refuser.
8. Les permissions côté JavaScript servent à l'interface, mais les règles RTDB doivent les faire respecter côté serveur.

## Points du code à migrer (index.html)

Le fichier contient plusieurs redéfinitions qui rendent les corrections partielles inopérantes. Il faut traiter les dernières définitions effectives, pas uniquement la première occurrence.

- `pushRemote()` / `pullRemote()` : synchronisation globale de `/rooms/{room}`, actuellement sans ID token.
- `pullPublicCatalog()` : lecture globale de `/rooms.json`, à remplacer par `/publicRooms.json`.
- `syncKey()` : synchronisation différentielle des tableaux `ev` et `p`, à authentifier et limiter à la salle autorisée.
- `startShare()`, `gpsSend()`, `stopShare()` : écritures GPS actuellement directes, à authentifier et à restreindre au participant concerné.
- `send()`, `askJoin()`, `patchMem()`, `answer()`, SOS : opérations RTDB directes à authentifier et autoriser par UID.
- `sendReg()` et les profils : garder le profil sous `users/{uid}` et protéger les demandes d'inscription dans la salle.
- Le flux de création doit initialiser `meta.ownerUid` et le flux de connexion doit obtenir/renouveler un ID token anonyme ou issu du compte facultatif.

## Pourquoi la bascule des règles n'est pas encore sûre

Le JavaScript actuel ne met pas encore en place de façon cohérente l'identité UID, la validation des membres et le catalogue public expurgé. Publier des règles permissives pour « faire remarcher » l'application réexposerait les positions. Publier des règles finales avant la migration du code rendrait plusieurs fonctions inopérantes. Les deux changements doivent être livrés et testés ensemble.

## Plan de validation obligatoire avant réouverture

Utiliser deux comptes/appareils anonymes distincts et les tests de règles Firebase (ou l'émulateur RTDB) :

| Scénario | Résultat attendu |
|---|---|
| Visiteur sans connexion lit `/publicRooms/{id}` | Autorisé, uniquement données publiées |
| Visiteur sans connexion lit `/rooms/{id}` | Refusé |
| Visiteur sans connexion lit `/rooms/{id}/loc` | Refusé |
| UID inconnu lit une salle privée | Refusé |
| UID inconnu écrit dans `p`, `loc`, `chat` ou `sos` | Refusé |
| Propriétaire lit/écrit sa salle | Autorisé |
| Chronométreur accepté avec permission | Uniquement actions autorisées |
| Chronométreur refusé ou révoqué | Refusé immédiatement |
| Coureur écrit sa propre position | Autorisé selon l'association UID/participant |
| Coureur écrit la position d'un autre participant | Refusé |
| Spectateur tente d'écrire dans `publicRooms` | Refusé |
| Profil utilisateur A lu par UID B | Refusé |

Après les tests, vérifier également les fonctions de chronométrage, synchronisation hors ligne, GPX, SOS, chat, inscriptions et exports sur mobile.

## Décision de déploiement

**Ne pas fusionner ni réactiver les règles RTDB sur la seule base de ce document.** Le présent fichier consigne l'audit et la cible technique ; il ne prétend pas que la migration du JavaScript ou les tests d'autorisation sont déjà réalisés. Garder le verrouillage d'urgence jusqu'à livraison d'un changement cohérent du code et des règles.
