# Pingouille

Surveillance de latence et de pertes sur plusieurs cibles à la fois. Le programme Windows mesure depuis le PC, avec `ping` et `tracert`.

## Télécharger

[Pingouille pour Windows](https://github.com/emmanuelbrossier/ping-tool/releases/latest/download/Pingouille-setup.exe)

Lancez `Pingouille-setup.exe`. Le programme utilise le navigateur déjà inclus dans Windows : il n’embarque plus Chromium, et il est beaucoup plus léger. Les mesures partent du PC, avec `ping` et `tracert`.

Toutes les versions : [github.com/emmanuelbrossier/ping-tool/releases](https://github.com/emmanuelbrossier/ping-tool/releases)

## Ce que ça fait

Pingouille envoie des mesures à intervalle régulier vers chaque cible, puis affiche la latence, les pertes et le chemin réseau. Le bleu indique une réponse, le rouge une perte.

### Cibles

- Jusqu’à **100 cibles** en même temps. Le nombre se règle dans l’interface (1 à 100).
- Adresse IPv4 ou nom de domaine (`1.1.1.1`, `192.168.1.1`, `google.com`).
- Raccourcis : Cloudflare, Google DNS, Google, GitHub.
- Chaque cible se met en pause, se relance ou se retire sans arrêter les autres.
- La liste, les échantillons et le réglage du nombre de cibles restent enregistrés dans le navigateur ou le programme.

### Mesures

- Intervalle au choix : **50 ms**, **100 ms**, **250 ms**, **500 ms**, **1 s**, **2 s**, **5 s**, ou une valeur libre de **10 ms** à **60 s**. Sous 100 ms, certains équipements peuvent limiter les réponses.
- Favoris : dossiers repliables par lieu ou client, avec un nom pour chaque adresse.
- Découverte d’une plage, par exemple `192.168.1.1-254` : nom, adresse matérielle, et accès au site, au bureau à distance, au partage ou à SSH quand le service répond. Le bouton **Ce poste** analyse seulement le sous-réseau utilisé par la machine ; les autres cartes restent à cocher. Les résultats restent affichés en changeant d’onglet, et les **12 derniers scans** sont gardés : on peut rouvrir un scan pour lancer des sondes ou les services encore proposés. Les équipements cochés peuvent être envoyés ensemble vers les sondes.
- Sur Windows, `ping` ICMP est utilisé dès qu’il est disponible. Sinon, repli sur une connexion TCP 443, puis TCP 80.
- Fenêtre affichée : **5 min**, **10 min**, **30 min**, **1 h**, **2 h**, ou une durée **personnalisée** de 1 minute à 24 heures.
- Pour chaque cible, sur la fenêtre choisie : latence courante, minimum, moyenne, maximum, gigue et pourcentage de perte.
- Graphique chronologique : courbe de latence et barres de perte. Une bande bleue marque la zone sous 100 ms quand l’échelle le permet, une bande ambre entre 100 et 200 ms.

### Chemin

- `tracert` (Windows) ou `traceroute` / `tracepath` (ailleurs) cartographie jusqu’à **12 sauts**.
- Le tableau liste chaque routeur : adresse, latence du sondage et perte si le saut n’a pas répondu.
- Le suivi continu interroge les **destinations**. Le traceroute décrit le chemin ; il n’envoie pas un ping permanent à chaque saut.

### Comparer les pertes

- On choisit les cibles à superposer.
- Les mesures sont alignées sur le même intervalle.
- Un épisode est classé :
  - **Isolée** — une seule cible perd pendant que les autres répondent. Ça oriente vers un port, un câble ou cet équipement.
  - **Simultanée** — toutes les cibles mesurées à cet instant perdent ensemble. Ça oriente vers un tronçon commun (box, lien WAN, switch amont).
  - **Partielle** — plusieurs cibles, mais pas toutes. Le groupe touché partage peut-être un même équipement.
- Des couloirs superposés montrent, cible par cible, les réponses et les pertes sur la même échelle de temps.

### Export

- **HTML** et **CSV**, depuis les sondes ou le rapport de comparaison.
- Le programme Windows ouvre une fenêtre pour choisir où enregistrer le fichier. Annuler ne crée rien.
- **CSV** : une ligne par instant, avec la latence et le marqueur `PERTE` de chaque cible, plus la portée (aucune, isolée, partielle, simultanée).
- **HTML** : le même historique, les lignes de perte en évidence, et le résumé des épisodes. L’export reprend le thème clair ou foncé actif.

### Thèmes

- **Foncé** et **Clair**. Le choix est mémorisé.
- Le bleu et le rouge gardent le même sens dans les deux thèmes.

## Programme Windows et version web

| | Programme Windows | Version web |
| --- | --- | --- |
| D’où partent les mesures | Du PC | Du serveur qui héberge la page |
| ICMP et chemin | API ICMP de Windows. `ping` et `tracert` servent de repli | Uniquement si ces commandes existent sur le serveur |
| Adresses privées | Oui, le LAN du PC | Non, si l’application est hébergée |

## Reconstruire

```bash
npm install
npm run desktop:win
```

La commande se lance sur Windows. Elle produit l’installateur dans `src-tauri/target/release/bundle/nsis/`. Le même build est aussi lancé par GitHub Actions, fichier `.github/workflows/windows.yml`.

---

# English

Latency and packet-loss monitoring for several targets at once. The Windows program measures from the PC, using `ping` and `tracert`.

## Download

[Pingouille for Windows](https://github.com/emmanuelbrossier/ping-tool/releases/latest/download/Pingouille-setup.exe)

Run `Pingouille-setup.exe`. The program uses the browser already included with Windows, so it no longer ships Chromium and is much lighter. Measurements come from the PC, using `ping` and `tracert`.

All releases: [github.com/emmanuelbrossier/ping-tool/releases](https://github.com/emmanuelbrossier/ping-tool/releases)

## What it does

Pingouille probes every target on a fixed interval, then shows latency, loss, and the network path. Blue means a reply. Red means a loss.

### Targets

- Up to **100 targets** at once. The limit is set in the UI (1 to 100).
- IPv4 address or hostname (`1.1.1.1`, `192.168.1.1`, `google.com`).
- Shortcuts: Cloudflare, Google DNS, Google, GitHub.
- Each target can be paused, resumed, or removed without stopping the others.
- The list, samples, and capacity are stored locally in the browser or the app.

### Probes

- Interval: **50 ms**, **100 ms**, **250 ms**, **500 ms**, **1 s**, **2 s**, **5 s**, or a custom value from **10 ms** to **60 s**. Below 100 ms, some equipment may limit replies.
- On Windows, ICMP `ping` is used when it is available. Otherwise the probe falls back to a TCP connection on port 443, then port 80.
- Visible window: **5 min**, **10 min**, **30 min**, **1 h**, **2 h**, or a **custom** duration from 1 minute to 24 hours.
- Per target, over the chosen window: current latency, minimum, average, maximum, jitter, and loss percentage.
- Timeline chart: a latency line and loss bars. A blue band marks the area under 100 ms when the scale allows it, and an amber band covers 100–200 ms.
- Range discovery, for example `192.168.1.1-254`: name, hardware address, and shortcuts to the site, remote desktop, file share or SSH when that service answers. **This PC** scans only the subnet the machine is using; the other cards stay unchecked. Results stay on screen when switching tabs, and the **last 12 scans** are kept so a previous scan can still send probes or open the services that answered. Checked devices can be sent to the probes together.

### Path

- `tracert` (Windows) or `traceroute` / `tracepath` (elsewhere) maps up to **12 hops**.
- The table lists each router: address, probe latency, and loss when the hop did not answer.
- Continuous probing hits the **destinations**. Traceroute describes the path; it does not keep pinging every hop.

### Comparing loss

- Pick which targets to overlay.
- Samples are aligned on the same interval.
- An episode is classified as:
  - **Isolated** — one target drops while the others reply. That points to a port, a cable, or that device.
  - **Simultaneous** — every target measured at that moment drops together. That points to a shared segment (gateway, WAN link, upstream switch).
  - **Partial** — several targets, but not all of them. The affected group may share one device.
- Overlay lanes show replies and losses for each target on the same time scale.

### Export

- **HTML** and **CSV**, from the probes page or the comparison report.
- The Windows program opens a dialog to choose where the file is saved. Cancelling writes nothing.
- **CSV**: one row per instant, with latency and a `PERTE` flag for each target, plus the scope (none, isolated, partial, simultaneous).
- **HTML**: the same history, loss rows highlighted, and the episode summary. The file follows the active light or dark theme.

### Themes

- **Dark** and **Light**. The choice is remembered.
- Blue and red keep the same meaning in both themes.

## Windows program and web app

| | Windows program | Web app |
| --- | --- | --- |
| Where probes run | On the PC | On the server hosting the page |
| ICMP and path | The Windows ICMP API. `ping` and `tracert` are the fallback | Only if those commands exist on the server |
| Private addresses | Yes, the PC’s LAN | No, when the app is hosted |

## Rebuild

```bash
npm install
npm run desktop:win
```

Run it on Windows. The installer is written to `src-tauri/target/release/bundle/nsis/`. The same build also runs in GitHub Actions, from `.github/workflows/windows.yml`.
