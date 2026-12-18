# Pingouille

Surveillance de latence et de pertes sur plusieurs cibles à la fois. Le programme Windows mesure depuis le PC, avec `ping` et `tracert`.

## Télécharger

Les trois fichiers sont sur la [page des versions](https://github.com/emmanuelbrossier/ping-tool/releases). Le programme affiche sa fenêtre avec un moteur de navigateur. Windows 10 et Windows 11 l’ont déjà. Un serveur, souvent, ne l’a pas, et on ne peut pas toujours l’installer. D’où trois fichiers, pour le même programme.

### Installateur — `Pingouille-setup-<version>.exe`

À prendre sur un PC ou un serveur où le navigateur de Windows est déjà là, et où l’on peut installer un logiciel.

Lancez le fichier. Il demande la langue, français ou anglais, puis range le programme dans le menu Démarrer. Rien à décompresser. L’interface du programme reste en français. Le numéro de version est affiché à droite des thèmes. Au démarrage, le programme compare cette version avec la dernière publiée. S’il en existe une plus récente, **Mettre à jour** télécharge l’installateur et l’ouvre. Si GitHub ne répond pas, **Vérifier** relance le contrôle.

### Portable — `Pingouille-portable-<version>.exe`

Même besoin : le navigateur de Windows doit déjà être là. La différence, c’est qu’il n’y a rien à installer. Un seul fichier, pratique sur une clé ou un dossier copié.

Ne le renommez pas. C’est le mot `portable` dans le nom qui lui dit de garder ses réglages à côté de lui, dans le dossier `donnees`, créé au premier lancement. **Mettre à jour** ouvre quand même l’installateur, pas un nouvel exe portable.

### Portable avec moteur — `Pingouille-chromium-<version>.zip`

À prendre quand le navigateur de Windows est absent et ne peut pas être installé, par exemple sur Windows Server. L’archive embarque le moteur Chromium. Elle pèse environ 420 Mo. Rien n’est installé sur le système.

Décompressez le dossier entier. Lancez `Pingouille-chromium.exe`. Le dossier `webview` doit rester à côté : c’est le moteur. Ne le renommez pas non plus. Les réglages vont dans `donnees`, comme pour l’autre portable.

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
- Sur Windows, `ping` ICMP est utilisé dès qu’il est disponible. Sinon, repli sur une connexion TCP 443, puis TCP 80.
- Fenêtre affichée : **1 h**, **2 h**, ou une durée **personnalisée** de 1 minute à 24 heures.
- Pour chaque cible, sur la fenêtre choisie : latence courante, minimum, moyenne, maximum, gigue et pourcentage de perte.
- Graphique chronologique : courbe de latence et barres de perte. Une bande bleue marque la zone sous 100 ms quand l’échelle le permet, une bande ambre entre 100 et 200 ms.

### Scan réseau

L’onglet **Scan réseau** cherche les équipements d’une plage. L’onglet **Sondes** pingue ensuite ceux qu’on décide de suivre. Le scan ne fait qu’un passage : il ne dessine pas le graphique.

- Les cartes réseau du poste sont listées (Ethernet, Wi-Fi, et les autres). Rien n’est coché au départ.
- **Ce poste** analyse seulement le sous-réseau réellement utilisé par la machine, par exemple `192.168.1.1-254`. Le VPN, le Bluetooth et les adresses `169.254` ne sont pas pris tout seuls.
- On peut cocher d’autres cartes, ou saisir une plage à la main (`192.168.1.1-254`), puis cliquer sur **Analyser**.
- Chaque équipement qui répond affiche son adresse, son nom, son adresse matérielle, son constructeur, son temps de réponse, et les services ouverts parmi : site web (80, 8080), site sécurisé (443, 8443), bureau à distance (3389), SSH (22), partage de fichiers (445), écran (5900). Si la machine masque son adresse matérielle, le constructeur indique « Adresse locale ».
- **Sonde**, sur une ligne, ajoute cette adresse aux sondes et lance le ping continu : latence, pertes et graphique. La ligne et le bouton passent alors en surbrillance, avec le libellé **Suivie**.
- On peut cocher plusieurs lignes puis **Suivre dans Sondes**. Les adresses partent ensemble dans l’onglet Sondes, dans la limite des 100 cibles. Un lien **Voir les sondes** y emmène.
- Quand un service a répondu, la ligne propose aussi de l’ouvrir : site, bureau à distance, partage ou SSH. Chaque type a sa couleur, dans la colonne des services et sur le bouton. **SSH** ouvre seulement une invite de commandes, sans utiliser le nom du poste. **Bureau à distance** ouvre la fenêtre de connexion avec l’adresse déjà écrite, sans lancer la session.
- Le tableau reste là si on passe aux sondes puis qu’on revient. Les **12 derniers scans** sont gardés dans **Historique**. On rouvre un ancien scan pour lancer encore des pings, ou pour ouvrir les services qui avaient répondu. **Oublier** retire l’entrée choisie.

### Switchs

L’onglet **Switchs** lit les ports d’un commutateur, en lecture seule. Aucune configuration n’est envoyée : seulement des commandes `show` déjà prévues. Le mot de passe n’est pas enregistré.

- **Cisco** : SSH. Ports, up ou down, VLAN, débit, erreurs, et la dernière coupure quand le switch la donne.
- **Netgear géré** (M4250, M4300 et les modèles avec un vrai SSH) : la même lecture. Les petits Netgear « smart », sans SSH, se lisent autrement : choisir **Netgear smart**.
- **Netgear smart** (GS324TP et la série S350) : pas de SSH. Il faut d’abord, sur la page du switch, une communauté SNMP en **Read Only**. Pingouille ne fait ensuite que des lectures : ports, up ou down, VLAN, débit, erreurs et dernière coupure.
- **UniFi** : ce n’est pas le SSH du switch, c’est le contrôleur du site. Adresse du contrôleur, identifiant, et le nom du site (`default` le plus souvent).
- **Suivre** relit toutes les 5 secondes. Un port qui passe down puis up, ou dont la dernière coupure change, apparaît dans les changements. Une micro-coupure que le switch n’a pas comptée reste invisible.
- Aruba et MikroTik ne sont pas encore lus.

### Scan Wi-Fi

L’onglet **Scan Wi-Fi** interroge la carte sans fil du poste. Sur un Windows sans Wi-Fi, comme un serveur, le programme démarre quand même : ces onglets indiquent simplement qu’aucune carte n’est prête.

- La borne à laquelle le PC est connecté est affichée en premier : nom du réseau, adresse MAC de la borne, signal en dBm et en %, débits de réception et d’émission.
- Le tableau liste les réseaux visibles. Une même nom peut apparaître plusieurs fois, une ligne par borne, avec son adresse MAC, son canal et s’il est chiffré.
- Le pourcentage reprend l’échelle de Windows : **−50 dBm = 100 %**, **−100 dBm = 0 %**. La couleur suit le signal : vert quand il est bon, puis jaune, orange et rouge quand il faiblit.
- **Actualiser** relance une recherche. **Suivre** la répète toutes les 8 secondes. Le résultat reste affiché si on change d’onglet.
- Si Windows masque les adresses MAC des autres bornes, il faut activer la localisation et autoriser les applications de bureau. L’adresse de la borne connectée reste affichée quand Windows la donne.

### Signal

L’onglet **Signal**, à côté de Scan Wi-Fi, suit le réseau auquel le poste est connecté. L’intervalle se choisit : **250 ms**, **500 ms**, **1 s** ou **2 s**. Le défaut est **500 ms**. Il ne relance pas une recherche des réseaux voisins. Le pourcentage et la couleur utilisent la même échelle que le scan : **−50 dBm = 100 %**, **−100 dBm = 0 %**, du vert vers le rouge. La courbe garde les trois dernières minutes. **Pause** fige la lecture.

### Scan disque

L’onglet **Scan disque** dessine le contenu d’un lecteur. On choisit le disque, puis **Analyser**. Les grands dossiers prennent plus de place, et leur contenu apparaît à l’intérieur. Le nom du dossier est écrit dans une bande en haut de son cadre. Un double-clic entre dans un dossier. Le fil au-dessus de la carte permet de revenir en arrière.

Le clic droit sur un bloc propose : zoom avant, zoom arrière, vue entière, ouvrir, supprimer, choisir un disque, réanalyser, afficher l’espace libre, propriétés. La suppression demande une confirmation et n’accepte pas le lecteur entier. Les raccourcis et les jonctions ne sont pas suivis, pour ne pas compter deux fois le même dossier.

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

- **HTML**, **CSV** et **PDF**, depuis les sondes ou le rapport de comparaison.
- Le programme Windows ouvre une fenêtre pour choisir où enregistrer le fichier. Annuler ne crée rien.
- **CSV** : une ligne par instant, avec la latence et le marqueur `PERTE` de chaque cible, plus la portée (aucune, isolée, partielle, simultanée).
- **HTML** : le même historique, les lignes de perte en évidence, et le résumé des épisodes. L’export reprend le thème clair ou foncé actif.
- **PDF** : le même rapport, en pages, avec les pertes en rouge. Chaque période sans perte tient en une ligne. Seules les pertes sont détaillées. Au-delà de 8 cibles, les suivantes sont regroupées dans la colonne des cibles en perte. L’historique ligne à ligne complet reste le CSV.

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

La commande se lance sur Windows. Elle produit l’installateur dans `src-tauri/target/release/bundle/nsis/`, et le programme seul dans `src-tauri/target/release/`. Le même build est aussi lancé par GitHub Actions, fichier `.github/workflows/windows.yml`. Il publie l’installateur, l’exe portable, et l’archive avec le moteur Chromium.

---

# English

Latency and packet-loss monitoring for several targets at once. The Windows program measures from the PC, using `ping` and `tracert`.

## Download

The three files are on the [releases page](https://github.com/emmanuelbrossier/ping-tool/releases). The program draws its window with a browser engine. Windows 10 and Windows 11 already have it. A server often does not, and it cannot always be installed. That is why there are three files, for the same program.

### Installer — `Pingouille-setup-<version>.exe`

Use this on a PC or a server that already has the Windows browser, and where a program can be installed.

Run the file. It asks for a language, French or English, then puts the program in the Start menu. Nothing to unzip. The program interface stays in French. The version number sits to the right of the theme buttons. On startup the program compares it with the latest published release. If a newer one exists, **Mettre à jour** downloads the installer and opens it. If GitHub does not answer, **Vérifier** runs the check again.

### Portable — `Pingouille-portable-<version>.exe`

Same requirement: the Windows browser must already be there. The difference is that nothing is installed. One file, useful on a USB stick or in a copied folder.

Do not rename it. The word `portable` in the name tells it to keep its settings beside it, in the `donnees` folder, created on first launch. **Mettre à jour** still opens the installer, not a new portable exe.

### Portable with the engine — `Pingouille-chromium-<version>.zip`

Use this when the Windows browser is missing and cannot be installed, for example on Windows Server. The archive carries the Chromium engine. It is about 420 MB. Nothing is installed on the system.

Unzip the whole folder. Run `Pingouille-chromium.exe`. The `webview` folder must stay beside it: that is the engine. Do not rename the exe either. Settings go in `donnees`, as with the other portable build.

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
- Visible window: **1 h**, **2 h**, or a **custom** duration from 1 minute to 24 hours.
- Per target, over the chosen window: current latency, minimum, average, maximum, jitter, and loss percentage.
- Timeline chart: a latency line and loss bars. A blue band marks the area under 100 ms when the scale allows it, and an amber band covers 100–200 ms.
- Favorites: collapsible folders by place or client, with a name for each address.

### Network scan

The **Scan réseau** tab looks for devices on a range. The **Probes** tab then pings the ones you choose to follow. The scan is a single pass: it does not draw the timeline.

- The PC’s network cards are listed (Ethernet, Wi-Fi, and the others). Nothing is checked at first.
- **This PC** (`Ce poste`) scans only the subnet the machine is actually using, for example `192.168.1.1-254`. VPN, Bluetooth and `169.254` addresses are not included on their own.
- Other cards can be checked, or a range typed by hand (`192.168.1.1-254`), then **Analyser**.
- Each device that answers shows its address, name, hardware address, manufacturer, response time, and open services among: web (80, 8080), secure web (443, 8443), remote desktop (3389), SSH (22), file share (445), screen (5900). If the machine hides its hardware address, the manufacturer column says “Adresse locale”.
- **Sonde**, on a row, adds that address to the probes and starts the continuous ping: latency, loss and the chart. The row and the button then highlight, and the label becomes **Suivie**.
- Several rows can be checked, then **Suivre dans Sondes**. The addresses are sent together to the Probes tab, up to the 100-target limit. **Voir les sondes** opens that tab.
- When a service answered, the row can also open it: site, remote desktop, file share or SSH. Each kind has its own color, in the service column and on the button. **SSH** only opens a command prompt, without using the PC’s user name. **Bureau à distance** opens the connection window with the address already filled in, without starting the session.
- The table stays if you switch to probes and come back. The **last 12 scans** are kept in **Historique**. An older scan can still start pings, or open the services that had answered. **Oublier** removes the selected entry.

### Switches

The **Switchs** tab reads a switch’s ports, and only reads them. No configuration is sent: only `show` commands that were chosen in advance. The password is not saved.

- **Cisco**: SSH. Ports, up or down, VLAN, speed, errors, and the last link flap when the switch reports it.
- **Managed Netgear** (M4250, M4300 and models with a real SSH): the same reading. Small “smart” Netgear switches, without SSH, use another choice: **Netgear smart**.
- **Netgear smart** (GS324TP and the S350 series): no SSH. First create an SNMP community set to **Read Only** on the switch’s own page. Pingouille then only reads: ports, up or down, VLAN, speed, errors and the last change.
- **UniFi**: not the switch’s SSH, the site controller. Controller address, user, and the site name (`default` most of the time).
- **Suivre** reads again every 5 seconds. A port that goes down then up, or whose last flap changes, shows up in the changes. A micro-outage the switch did not count stays invisible.
- Aruba and MikroTik are not read yet.

### Wi-Fi scan

The **Scan Wi-Fi** tab asks the computer’s wireless card. On a Windows without Wi-Fi, such as a server, the program still starts: these tabs simply say that no card is ready.

- The access point the PC is connected to is shown first: network name, the access point’s MAC address, signal in dBm and percent, and receive and transmit rates.
- The table lists visible networks. The same name can appear more than once, one row per access point, with its MAC address, channel, and whether it is encrypted.
- The percentage uses the Windows scale: **−50 dBm = 100%**, **−100 dBm = 0%**. The color follows the signal: green when it is strong, then yellow, orange and red as it weakens.
- **Actualiser** scans again. **Suivre** repeats that every 8 seconds. The result stays on screen if you change tabs.
- If Windows hides the MAC addresses of the other access points, turn location on and allow desktop apps. The connected access point’s address is still shown when Windows provides it.

### Signal

The **Signal** tab, next to Scan Wi-Fi, follows the network the PC is connected to. The interval is a choice: **250 ms**, **500 ms**, **1 s**, or **2 s**. The default is **500 ms**. It does not scan the nearby networks again. The percentage and the color use the same scale as the scan: **−50 dBm = 100%**, **−100 dBm = 0%**, from green to red. The curve keeps the last three minutes. **Pause** freezes the reading.

### Disk scan

The **Scan disque** tab draws what is on a drive. Pick the disk, then **Analyser**. Large folders take more room, and their contents are drawn inside them. The folder name sits in a band at the top of its frame. A double-click opens a folder. The trail above the map steps back.

Right-click a block for: zoom in, zoom out, full view, open, delete, choose a disk, rescan, show free space, properties. Delete asks for confirmation and refuses the drive itself. Shortcuts and junctions are not followed, so a folder is not counted twice.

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

- **HTML**, **CSV** and **PDF**, from the probes page or the comparison report.
- The Windows program opens a dialog to choose where the file is saved. Cancelling writes nothing.
- **CSV**: one row per instant, with latency and a `PERTE` flag for each target, plus the scope (none, isolated, partial, simultaneous).
- **HTML**: the same history, loss rows highlighted, and the episode summary. The file follows the active light or dark theme.
- **PDF**: the same report, paged, with losses in red. Each period without loss is one line. Only the losses are detailed. Past 8 targets, the others are grouped in the loss column. The full line-by-line history remains the CSV.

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

Run it on Windows. The installer is written to `src-tauri/target/release/bundle/nsis/`, and the program alone to `src-tauri/target/release/`. The same build also runs in GitHub Actions, from `.github/workflows/windows.yml`. It publishes the installer, the portable exe, and the archive that carries the Chromium engine.
