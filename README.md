# Tracegrid

Surveillance réseau, jusqu'à 10 cibles en parallèle : latence, pertes de paquets et chemin.

## Fonctions

- Suivi continu (1 s, 2 s ou 5 s). Le nombre de cibles se choisit, jusqu'à 100
- Graphique de latence, avec les pertes marquées
- Rapport entre les cibles choisies : perte isolée, partielle ou simultanée
- Export CSV et HTML de la chronologie superposée, pertes mises en évidence
- Découverte de chemin via `traceroute`, `tracepath` ou `tracert` quand l'outil est installé

Les mesures partent de la machine qui exécute le serveur, pas du navigateur.
Sur Windows, `ping` et `tracert` sont utilisés automatiquement s'ils répondent.

## Code

| Fichier | Rôle |
| --- | --- |
| `src/lib/probe.server.ts` | Sonde ICMP ou TCP, et traceroute |
| `src/lib/monitor-store.ts` | Cibles, historique, préférences |
| `src/components/monitor/app.tsx` | Interface |
| `src/components/monitor/timeline.tsx` | Graphique chronologique |

## Lancer

Nécessite Node 22.

```bash
npm install
npm run dev
```
