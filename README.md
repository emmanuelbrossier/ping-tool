# Tracegrid

Surveillance réseau, jusqu'à 10 cibles en parallèle : latence, pertes de paquets et chemin.

## Fonctions

- Suivi continu (1 s, 2 s ou 5 s) avec graphique de latence et marqueurs de perte
- Résumé : actuelle, moyenne, min, max, pertes, gigue
- Découverte de chemin via `traceroute`, `tracepath` ou `tracert` quand l'outil est installé
- Sans ICMP, repli sur une sonde TCP (port 443, puis 80)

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
