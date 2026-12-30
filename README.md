# Pingouille

Pingouille regroupe, sur un PC Windows, des outils pour le réseau, les équipements et le poste. Tout part de la machine qui lance le programme.

## Fonctions

- **Sondes.** Latence et pertes vers plusieurs adresses, dans le temps.
- **Scan réseau.** Un passage sur une plage du poste. Une ligne peut partir en sonde, en SSH ou en bureau à distance.
- **SSH.** Terminal et fichiers d’une machine. Les favoris gardent l’adresse, le port et l’identifiant.
- **Scan Wi-Fi.** Les bornes visibles, et celle à laquelle le poste est connecté.
- **Signal Wi-Fi.** La courbe du réseau connecté, sans rescanner les voisins.
- **Switchs.** Lecture des ports. Rien n’est modifié sur l’équipement.
- **Scan disque.** Où part l’espace d’un lecteur.
- **Outils.** Ouvre une fenêtre de Windows.

## Outils

**Outils** n’affiche rien dans Pingouille. Il ouvre la fenêtre Windows correspondante. La commande d’origine est écrite à droite, entre parenthèses, pour qu’on reconnaisse ce qu’on lancerait à la main.

- Moniteur de ressources (`resmon`)
- Historique de fiabilité (`perfmon /rel`)
- Programmes et fonctionnalités (`appwiz.cpl`)
- Connexions réseau (`ncpa.cpl`)
- Utilisateurs et groupes locaux (`lusrmgr.msc`)
- Informations système (`msinfo32`)
- Gestionnaire de périphériques (`devmgmt.msc`)
- Propriétés système (`sysdm.cpl`)

<img width="1211" height="368" alt="image" src="https://github.com/user-attachments/assets/3c35d371-6c85-4171-a9f3-230ce2b4768c" />


## Sondes

Les sondes suivent la latence et les pertes dans le temps, vers plusieurs adresses à la fois. On voit si un lien décroche, et si plusieurs cibles tombent ensemble ou une seule.

On ajoute une adresse IPv4 ou un nom (`192.168.1.1`, `1.1.1.1`, `google.com`), jusqu’à 100 cibles. Quatre raccourcis sont proposés : Cloudflare, Google DNS, Google, GitHub. Une cible se met en pause ou se retire sans arrêter les autres.

L’intervalle va de 10 ms à 60 s. Le défaut est 100 ms. En dessous, certains équipements se mettent à ignorer les requêtes : les pertes affichées montent alors sans que le lien soit vraiment en cause.

La fenêtre affichée est 1 h, 2 h, ou une durée libre entre 1 minute et 24 heures. Pour chaque cible, sur cette fenêtre : latence du moment, minimum, moyenne, maximum, gigue, pourcentage de perte. Le graphique montre la courbe et les pertes. Une bande bleue marque la zone sous 100 ms, une bande ambre entre 100 et 200 ms, quand l’échelle le permet.

Sur Windows, la mesure part en ICMP. Si ça ne passe pas, le programme essaie une connexion TCP sur le port 443, puis sur le 80.

**Favoris** range les adresses dans des dossiers, distincts de ceux du SSH. Un clic sur une adresse l’ajoute aux sondes.

**Détail** suit une cible. **Comparer** en superpose plusieurs, alignées sur le même intervalle. Chaque trou est classé :

- isolée : une seule cible perd, les autres répondent. Souvent un câble, un port, ou cet équipement ;
- partielle : plusieurs, mais pas toutes. Elles partagent peut-être un même bout de réseau ;
- simultanée : toutes tombent en même temps. Plutôt la box, le lien opérateur, ou le switch d’amont.

Le traceroute (`tracert`) décrit le chemin, jusqu’à 12 sauts. Il n’envoie pas un ping en continu à chaque routeur. Le suivi continu, c’est pour les destinations.

Depuis les sondes ou la comparaison : HTML, CSV, PDF. Le programme Windows demande où enregistrer le fichier. Annuler ne crée rien. Le CSV a une ligne par instant, avec la latence et le marqueur `PERTE` de chaque cible, et la portée : aucune, isolée, partielle ou simultanée. Le HTML reprend l’historique et le résumé, dans le thème en cours. Le PDF détaille les pertes en rouge. Une période sans perte tient en une seule ligne. Au-delà de 8 cibles, les suivantes sont regroupées. L’historique complet, ligne à ligne, reste le CSV.

<img width="1920" height="838" alt="image" src="https://github.com/user-attachments/assets/c8c5c8c4-2495-4024-8677-78457a782c9b" />


## Scan réseau

Un passage sur une plage, pas un graphique. Les cartes du poste sont listées, et rien n’est coché au départ. **Ce poste** ne prend que le sous-réseau réellement utilisé, par exemple `192.168.1.1-254`. Le VPN, le Bluetooth et les adresses `169.254` ne s’ajoutent pas tout seuls. On peut cocher d’autres cartes, ou écrire une plage à la main.

Une machine qui répond affiche son adresse, son nom, son adresse matérielle, son constructeur, son temps de réponse, et les services ouverts : web (80, 8080), web chiffré (443, 8443), bureau à distance (3389), SSH (22), partage (445), écran (5900). Si l’adresse matérielle est masquée, le constructeur indique « Adresse locale ».

**Sonde** envoie l’adresse dans l’onglet Sondes et lance le ping. Plusieurs lignes partent ensemble avec **Suivre dans Sondes**, dans la limite des 100 cibles.

Quand un service a répondu, on peut l’ouvrir. SSH ouvre l’onglet du même nom, avec l’adresse et le port déjà remplis, sans reprendre le nom de l’utilisateur du poste. Le bureau à distance ouvre la fenêtre de connexion avec l’adresse déjà remplie, sans lancer la session.

Le tableau reste affiché si on change d’onglet. Les 12 derniers scans sont dans **Historique**. **Oublier** en retire un.

<img width="1920" height="1028" alt="image" src="https://github.com/user-attachments/assets/1e3c0db4-952d-4758-8ab1-5f6d778c9250" />


## SSH

L’onglet **SSH** ouvre un terminal et, à côté, les fichiers du serveur. Le bord de cette liste se tire pour l’élargir. **Ajouter un fichier** envoie un fichier du poste dans le dossier affiché. On peut aussi créer un dossier, renommer, télécharger ou supprimer.

**Favoris** range les connexions dans des dossiers à part, pas ceux des sondes. Un clic remplit l’adresse, le port et l’identifiant. Le mot de passe n’est pas enregistré. La première connexion montre la clé du serveur : elle n’est gardée que si on la reconnaît.

L’idée vient de [TermDock](https://github.com/LabLaurent/TermDock), par Laurent. Le code, lui, est celui de Pingouille.

<img width="1919" height="1032" alt="image" src="https://github.com/user-attachments/assets/820b6c56-fba4-4968-9ecc-e5d94816c334" />


## Scan Wi-Fi

**Scan Wi-Fi** interroge la carte du poste. Sur un Windows sans Wi-Fi, un serveur par exemple, le programme démarre quand même : l’onglet dit simplement qu’aucune carte n’est prête.

La borne à laquelle le PC est connecté est en premier : nom, adresse MAC, signal en dBm et en %, débits de réception et d’émission. Ensuite, les réseaux visibles. Un même nom peut revenir plusieurs fois, une ligne par borne, avec son canal et s’il est chiffré.

Le pourcentage reprend l’échelle de Windows : −50 dBm vaut 100 %, −100 dBm vaut 0 %. La couleur va du vert au rouge. **Actualiser** relance une recherche. **Suivre** la répète toutes les 8 secondes.

Si Windows masque les adresses MAC des autres bornes, il faut activer la localisation et autoriser les applications de bureau. L’adresse de la borne connectée reste affichée quand Windows la donne.

<img width="1920" height="1031" alt="image" src="https://github.com/user-attachments/assets/8e428afc-c8e5-46bc-9918-b7fbf25e9dd3" />


## Signal Wi-Fi

**Signal Wi-Fi** suit seulement le réseau auquel le poste est connecté. Il ne rescane pas les voisins. L’intervalle se choisit entre 250 ms et 2 s, 500 ms par défaut. La courbe garde les trois dernières minutes. **Pause** fige la lecture.

<img width="1920" height="565" alt="image" src="https://github.com/user-attachments/assets/8639b790-7f74-44ba-8461-d4f17dce591a" />


## Switchs

Lecture seule. Le mot de passe n’est pas enregistré, et rien n’est écrit sur l’équipement.

Cisco et les Netgear qui ont un vrai SSH sont lus avec des commandes `show` déjà prévues : ports, up ou down, VLAN, débit, erreurs, et la dernière coupure quand le switch la donne. Pour un Netgear sans SSH, choisissez **Netgear smart** : c’est le mot de passe de sa page web, pas une communauté à créer. La session ne sert qu’à lire. Le VLAN et les erreurs restent parfois vides, si la page ne les donne pas.

UniFi, ce n’est pas le SSH du switch. C’est le contrôleur : son adresse, un identifiant, et le nom du site (`default` le plus souvent).

**Suivre** relit toutes les 5 secondes. Un port qui passe down puis up, ou dont la dernière coupure change, apparaît dans la liste. Une micro-coupure que le switch n’a pas comptée ne se voit pas.

## Scan disque

On choisit un lecteur, puis **Analyser**. Les gros dossiers prennent plus de place, et ce qu’ils contiennent apparaît dedans. Le nom du dossier est écrit dans une bande en haut de son cadre. Un double-clic entre dedans, le fil au-dessus sert à remonter.

Le clic droit propose le zoom, la vue entière, ouvrir, supprimer, changer de disque, réanalyser, l’espace libre, les propriétés. La suppression demande une confirmation et refuse le lecteur entier. Les raccourcis et les jonctions ne sont pas suivis, pour ne pas compter deux fois le même dossier.

<img width="1920" height="1030" alt="image" src="https://github.com/user-attachments/assets/9c5765f0-2397-46ca-a88a-db805a530bed" />


## Quel fichier prendre

Les trois fichiers sont sur la [page des versions](https://github.com/emmanuelbrossier/ping-tool/releases). C’est le même programme. Ce qui change, c’est le moteur qui dessine la fenêtre.

Au lancement, le programme regarde s’il existe une version plus récente. **Mettre à jour** télécharge l’installateur et l’ouvre. Si GitHub ne répond pas, **Vérifier** relance le contrôle.

Windows 10 et Windows 11 ont déjà ce moteur. Un Windows Server, souvent, ne l’a pas, et on n’a pas toujours le droit de l’installer.

**Installateur**, `Pingouille-setup-<version>.exe`. Pour un poste où l’on peut installer un logiciel, et où le moteur de Windows est déjà là. L’assistant demande sa langue, français ou anglais, puis range le programme dans le menu Démarrer. À la fin, trois cases : raccourci sur le bureau, épingler à la barre des tâches, et lancer Pingouille. Rien à décompresser. Cette langue ne concerne que l’installation. Dans le programme, **FR / EN** choisit la langue de l’interface.

**Portable**, `Pingouille-portable-<version>.exe`. Même condition sur le moteur. Un seul fichier, rien à installer, pratique sur une clé. Ne le renommez pas. C’est le mot `portable` dans le nom qui lui dit de garder ses réglages à côté de lui, dans le dossier `donnees`, créé au premier lancement. **Mettre à jour** ouvre quand même l’installateur, pas un nouvel exe portable.

**Portable avec le moteur**, `Pingouille-chromium-<version>.zip`. Quand le moteur de Windows manque. L’archive fait environ 420 Mo et n’installe rien sur le système. Décompressez tout le dossier, lancez `Pingouille-chromium.exe`, et laissez `webview` à côté : c’est le moteur. Ne renommez pas l’exe non plus. Les réglages vont dans `donnees`, comme pour l’autre portable.

## Programme Windows et page web

Le programme mesure depuis le PC. Le réseau local est visible, y compris les adresses privées. La page web mesure depuis le serveur qui l’héberge : les adresses du réseau du visiteur n’y sont pas. ICMP et traceroute n’y marchent que si le serveur a les commandes. SSH, les switchs, le Wi-Fi, les disques et le menu Outils sont ceux du programme Windows.

## Reconstruire

```bash
npm install
npm run desktop:win
```

À lancer sur Windows. L’installateur sort dans `src-tauri/target/release/bundle/nsis/`, le programme seul dans `src-tauri/target/release/`. Le même build tourne dans GitHub Actions, fichier `.github/workflows/windows.yml`, et publie les trois fichiers.

## Licence

Pingouille © 2026 Emmanuel Brossier est sous la [licence MIT](https://opensource.org/license/mit), avec la [Commons Clause v1.0](https://commonsclause.com/). Le texte qui fait foi est le fichier [LICENSE](https://github.com/emmanuelbrossier/ping-tool/blob/main/LICENSE).

La MIT permet de copier, modifier, partager et utiliser le programme, y compris dans un cadre commercial. La Commons Clause retire le droit de le vendre. Le mot « Sell », dans cette clause, vise le fait de fournir à des tiers, contre de l’argent ou une autre contrepartie, un produit ou un service dont la valeur vient entièrement ou pour l’essentiel de Pingouille. Vendre le programme, une version modifiée, un hébergement payant, ou un support payant du programme, est donc exclu. S’en servir au travail, sans le vendre, reste permis.

La MIT et la Commons Clause demandent de garder l’avis de copyright et ces deux textes dans toute copie. Un fork cite donc Emmanuel Brossier.

L’écran SSH reprend une idée de [TermDock](https://github.com/LabLaurent/TermDock), par Laurent, publié sous la [licence MIT](https://opensource.org/license/mit), sans Commons Clause. Ce code n’est pas repris ici.

---

# English

Pingouille gathers, on a Windows PC, tools for the network, the devices and the machine. Everything starts from the computer that runs the program.

## Functions

- **Sondes.** Latency and loss toward several addresses, over time.
- **Scan réseau.** One pass over a range on this PC. A row can go to the probes, to SSH, or to Remote Desktop.
- **SSH.** A terminal and the files of a machine. Favorites keep the address, the port and the user.
- **Scan Wi-Fi.** The visible access points, and the one this PC is connected to.
- **Signal Wi-Fi.** The curve of the connected network, without scanning the neighbours again.
- **Switchs.** A reading of the ports. Nothing is changed on the device.
- **Scan disque.** Where the space on a drive goes.
- **Outils.** Opens a Windows window.

## Outils

**Outils** draws nothing inside Pingouille. It opens the matching Windows window. The original command is written on the right, in parentheses, so it is the same one you would type by hand.

- Resource Monitor (`resmon`)
- Reliability Monitor (`perfmon /rel`)
- Programs and Features (`appwiz.cpl`)
- Network Connections (`ncpa.cpl`)
- Local Users and Groups (`lusrmgr.msc`)
- System Information (`msinfo32`)
- Device Manager (`devmgmt.msc`)
- System Properties (`sysdm.cpl`)

## Probes (Sondes)

Probes follow latency and packet loss over time, against several addresses at once. They show whether a link is dropping, and whether several targets fail together or only one of them does.

Add an IPv4 address or a name (`192.168.1.1`, `1.1.1.1`, `google.com`), up to 100 targets. Four shortcuts are offered: Cloudflare, Google DNS, Google, GitHub. A target can be paused or removed without stopping the others.

The interval runs from 10 ms to 60 s. The default is 100 ms. Below that, some equipment starts ignoring the requests, and the loss figure rises even though the link is fine.

The visible window is 1 hour, 2 hours, or any length from 1 minute to 24 hours. For each target, over that window: current latency, minimum, average, maximum, jitter, and loss percentage. The chart shows the curve and the losses. A blue band marks the area under 100 ms, an amber band the area between 100 and 200 ms, when the scale allows it.

On Windows the probe is ICMP. If that does not get through, the program tries a TCP connection on port 443, then on port 80.

**Favoris** keeps addresses in folders, separate from the SSH ones. Clicking an address adds it to the probes.

**Détail** follows one target. **Comparer** overlays several, lined up on the same interval. Each gap is classed as:

- isolated: one target drops, the others reply. Often a cable, a port, or that device;
- partial: several, but not all of them. They may share one stretch of the network;
- simultaneous: all of them drop at once. More likely the gateway, the WAN link, or the upstream switch.

Traceroute (`tracert`) describes the path, up to 12 hops. It does not keep pinging every router. Continuous probing is for the destinations.

From the probes or the comparison: HTML, CSV, PDF. The Windows program asks where to save the file. Cancelling writes nothing. The CSV has one row per instant, with the latency and a `PERTE` flag for each target, and the scope: none, isolated, partial, or simultaneous. The HTML repeats the history and the summary, in the theme that is on. The PDF spells out the losses in red. A stretch without loss is a single line. Past 8 targets, the rest are grouped. The full line-by-line history remains the CSV.

## Network scan (Scan réseau)

One pass over a range, not a chart. The PC’s network cards are listed, and nothing is checked at first. **Ce poste** takes only the subnet the machine is actually using, for example `192.168.1.1-254`. VPN, Bluetooth and `169.254` addresses are not added on their own. Other cards can be checked, or a range typed by hand.

A machine that answers shows its address, name, hardware address, manufacturer, response time, and open services: web (80, 8080), secure web (443, 8443), remote desktop (3389), SSH (22), file share (445), screen (5900). If the hardware address is hidden, the manufacturer column says “Adresse locale”.

**Sonde** sends the address to the probes tab and starts the ping. Several rows go together with **Suivre dans Sondes**, up to the limit of 100 targets.

When a service answered, it can be opened. SSH opens the SSH tab, with the address and port already filled in, without using the name of the user signed in on the PC. Remote desktop opens the connection window with the address already filled in, and does not start the session.

The table stays if you change tabs. The last 12 scans are kept under **Historique**. **Oublier** removes one.

## SSH

The **SSH** tab opens a terminal and, beside it, the server’s files. Drag the edge of that list to make it wider. **Ajouter un fichier** sends a file from this PC into the folder on screen. A folder can also be created, and a file renamed, downloaded or deleted.

**Favoris** keeps connections in their own folders, not the probe folders. A click fills in the address, the port and the user. The password is not saved. The first connection shows the server key, and keeps it only if you accept it.

The idea comes from [TermDock](https://github.com/LabLaurent/TermDock), by Laurent. The code is Pingouille’s.

## Wi-Fi scan (Scan Wi-Fi)

**Scan Wi-Fi** asks the computer’s wireless card. On a Windows without Wi-Fi, a server for example, the program still starts: the tab simply says that no card is ready.

The access point the PC is connected to comes first: name, MAC address, signal in dBm and percent, receive and transmit rates. Then the visible networks. The same name can appear more than once, one row per access point, with its channel and whether it is encrypted.

The percentage uses the Windows scale: −50 dBm is 100%, −100 dBm is 0%. The color runs from green to red. **Actualiser** scans again. **Suivre** repeats that every 8 seconds.

If Windows hides the MAC addresses of the other access points, turn location on and allow desktop apps. The connected access point’s address is still shown when Windows provides it.

## Wi-Fi signal (Signal Wi-Fi)

**Signal Wi-Fi** follows only the network the PC is connected to. It does not scan the neighbours again. The interval is a choice between 250 ms and 2 s, 500 ms by default. The curve keeps the last three minutes. **Pause** freezes the reading.

## Switches (Switchs)

Read only. The password is not saved, and nothing is written to the device.

Cisco, and Netgear switches that have a real SSH, are read with `show` commands chosen in advance: ports, up or down, VLAN, speed, errors, and the last flap when the switch reports it. For a Netgear without SSH, choose **Netgear smart**. That is the password of its web page, not a community to create. The session is only used to read. VLAN and errors are sometimes empty, when the page does not provide them.

UniFi is not the switch’s SSH. It is the controller: its address, a user, and the site name (`default` most of the time).

**Suivre** reads again every 5 seconds. A port that goes down then up, or whose last flap changes, shows up in the list. A micro-outage the switch did not count stays invisible.

## Disk (Scan disque)

Pick a drive, then **Analyser**. Large folders take more room, and what they contain is drawn inside them. The folder name sits in a band at the top of its frame. A double-click opens a folder. The trail above the map steps back.

Right-click for zoom, the full view, open, delete, another disk, rescan, free space, or properties. Delete asks for confirmation and refuses the drive itself. Shortcuts and junctions are not followed, so a folder is not counted twice.

## Which file to take

The three files are on the [releases page](https://github.com/emmanuelbrossier/ping-tool/releases). Same program. What changes is the engine that draws the window.

On startup the program checks for a newer release. **Mettre à jour** downloads the installer and opens it. If GitHub does not answer, **Vérifier** tries again.

Windows 10 and Windows 11 already have that engine. Windows Server often does not, and you cannot always install it.

**Installer**, `Pingouille-setup-<version>.exe`. For a machine where software can be installed, and where the Windows engine is already present. The wizard asks for a language, French or English, then puts the program in the Start menu. At the end, three checkboxes: a desktop shortcut, pin to the taskbar, and launch Pingouille. Nothing to unzip. That language is only for the installer. Inside the program, **FR / EN** chooses the interface language.

**Portable**, `Pingouille-portable-<version>.exe`. Same requirement for the engine. One file, nothing installed, handy on a USB stick. Do not rename it. The word `portable` in the name is what tells it to keep its settings beside it, in a `donnees` folder created on first launch. **Mettre à jour** still opens the installer, not a new portable exe.

**Portable with the engine**, `Pingouille-chromium-<version>.zip`. For when the Windows engine is missing. The archive is about 420 MB and installs nothing on the system. Unzip the whole folder, run `Pingouille-chromium.exe`, and leave `webview` next to it: that is the engine. Do not rename the exe either. Settings go in `donnees`, as with the other portable build.

## Windows program and web page

The program measures from the PC. The local network is visible, including private addresses. The web page measures from the server that hosts it: addresses on the visitor’s network are not. ICMP and traceroute only work there if the server has the commands. SSH, the switches, Wi-Fi, the disks and the Outils menu belong to the Windows program.

## Rebuild

```bash
npm install
npm run desktop:win
```

Run it on Windows. The installer is written to `src-tauri/target/release/bundle/nsis/`, and the program alone to `src-tauri/target/release/`. The same build runs in GitHub Actions, from `.github/workflows/windows.yml`, and publishes the three files.

## Licence

Pingouille © 2026 Emmanuel Brossier is under the [MIT license](https://opensource.org/license/mit), with the [Commons Clause v1.0](https://commonsclause.com/). The binding text is the [LICENSE](https://github.com/emmanuelbrossier/ping-tool/blob/main/LICENSE) file.

MIT allows copying, changing, sharing, and using the program, including for commercial work. The Commons Clause removes the right to sell it. “Sell”, in that clause, means providing to third parties, for a fee or other consideration, a product or service whose value derives, entirely or substantially, from Pingouille. Selling the program, a modified version, paid hosting, or paid support of the program is therefore excluded. Using it at work, without selling it, remains allowed.

MIT and the Commons Clause require the copyright notice and both texts to stay with every copy. A fork therefore credits Emmanuel Brossier.

The SSH screen takes an idea from [TermDock](https://github.com/LabLaurent/TermDock), by Laurent, published under the [MIT license](https://opensource.org/license/mit), without the Commons Clause. That code is not included here.
