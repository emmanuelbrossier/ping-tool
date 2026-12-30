import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

export type Lang = "fr" | "en";

type I18nValue = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (fr: string, en: string) => string;
  msg: (message: string) => string;
  locale: string;
};

const Ctx = createContext<I18nValue | null>(null);
const STORAGE_KEY = "tracegrid.lang";

const MESSAGES: Record<string, string> = {
  "Mesure impossible.": "Measurement failed.",
  "Chemin indisponible.": "Path unavailable.",
  "Analyse impossible.": "Scan failed.",
  "Analyse du disque impossible.": "Disk scan failed.",
  "Lecture du switch impossible.": "Could not read the switch.",
  "Lecture du signal impossible.": "Could not read the signal.",
  "Lecture Wi-Fi impossible.": "Could not read Wi-Fi.",
  "Adresse invalide.": "Invalid address.",
  "Port non pris en charge.": "Unsupported port.",
  "Impossible d'ouvrir l'invite de commandes.": "Could not open the command prompt.",
  "Action inconnue.": "Unknown action.",
  "Impossible d'ouvrir l'outil.": "Could not open the tool.",
  "Impossible d'ouvrir la page.": "Could not open the page.",
  "Page inconnue.": "Unknown page.",
  "Cette page s'ouvre depuis le programme Windows.": "This page opens from the Windows program.",
  "Impossible de préparer le bureau à distance.": "Could not prepare Remote Desktop.",
  "Impossible d'ouvrir le bureau à distance.": "Could not open Remote Desktop.",
  "Enregistrement impossible.": "Could not save the file.",
  "Export illisible.": "Unreadable export.",
  "Téléchargement impossible.": "Download failed.",
  "L'installateur n'a pas pu démarrer.": "The installer could not start.",
  "La mise à jour s'installe depuis le programme Windows.": "Updates install from the Windows program.",
  "Indique l'adresse et l'identifiant.": "Enter the address and the user name.",
  "Port invalide.": "Invalid port.",
  "Session fermée.": "Session closed.",
  "Choix du fichier impossible.": "Could not choose a file.",
  "La dernière version est inaccessible.": "The latest version is unreachable.",
  "L'installateur est introuvable.": "The installer was not found.",
  "Téléchargement interrompu.": "Download interrupted.",
  "Le fichier reçu n'est pas l'installateur.": "The file received is not the installer.",
  "Adresse introuvable.": "Address not found.",
  "Lecture SNMP impossible.": "SNMP read failed.",
  "SNMP n'a rien renvoyé.": "SNMP returned nothing.",
  "SNMP injoignable.": "SNMP is unreachable.",
  "SNMP injoignable. Active une communauté en lecture seule sur le switch.": "SNMP is unreachable. Enable a read-only community on the switch.",
  "Réponse SNMP illisible.": "Unreadable SNMP reply.",
  "Communauté refusée, ou lecture SNMP refusée.": "Community rejected, or SNMP read denied.",
  "Outil inconnu.": "Unknown tool.",
  "Ces outils s'ouvrent depuis le programme Windows.": "These tools open from the Windows program.",
  "Aucune cible à mesurer.": "No target to measure.",
  "Indiquez un nom de domaine ou une IPv4.": "Enter a domain name or an IPv4 address.",
  "Adresse non autorisée.": "Address not allowed.",
  "Mot de passe invalide.": "Invalid password.",
  "Marque non prise en charge.": "Unsupported brand.",
  "Identifiant invalide.": "Invalid user name.",
  "Commande refusée : lecture seule.": "Command refused: read only.",
  "Aucun port lu. Le switch n'a peut-être pas répondu à une commande show.": "No port was read. The switch may not have answered a show command.",
  "Identifiant refusé.": "User name rejected.",
  "Site UniFi invalide.": "Invalid UniFi site.",
  "Aucun switch lu sur le contrôleur.": "No switch was read from the controller.",
  "Identifiant refusé, ou contrôleur UniFi introuvable.": "User rejected, or UniFi controller not found.",
  "Le contrôleur n'a pas renvoyé les ports.": "The controller did not return the ports.",
  "Contrôleur UniFi injoignable.": "UniFi controller unreachable.",
  "Le serveur n'a pas répondu.": "The server did not answer.",
  "Transfert interrompu.": "Transfer interrupted.",
  "Réponse inattendue.": "Unexpected reply.",
  "Aucune carte Wi-Fi n'est prête.": "No Wi-Fi adapter is ready.",
  "Le signal Wi-Fi se lit depuis le programme Windows.": "Wi-Fi signal is read from the Windows program.",
  "La sonde Wi-Fi fonctionne sur le programme Windows.": "The Wi-Fi scan runs in the Windows program.",
  "La carte Wi-Fi n'a pas répondu.": "The Wi-Fi adapter did not answer.",
  "L'analyse a été interrompue. Essaie une plage plus courte.": "The scan was interrupted. Try a shorter range.",
  "Indique une plage, par exemple 192.168.1.1-254.": "Enter a range, for example 192.168.1.1-254.",
  "La fin de la plage est avant le début.": "The end of the range is before the start.",
  "Les adresses de diffusion ne se sondent pas.": "Broadcast addresses are not probed.",
  "L'analyse de disque fonctionne sur le programme Windows.": "Disk scan runs in the Windows program.",
  "L'ouverture se fait depuis le programme Windows.": "Opening is done from the Windows program.",
  "Les propriétés s'ouvrent depuis le programme Windows.": "Properties open from the Windows program.",
  "Aucun élément à traiter.": "Nothing to process.",
  "Chemin refusé.": "Path refused.",
  "Le lecteur entier ne peut pas être modifié.": "The whole drive cannot be changed.",
  "Choisis un lecteur, par exemple C:\\.": "Choose a drive, for example C:\\.",
  "Propriétés indisponibles.": "Properties unavailable.",
  "Connecté, mais la page des ports n'est pas reconnue.": "Signed in, but the port page was not recognized.",
  "Mot de passe refusé.": "Password rejected.",
  "La page de connexion du switch n'a pas été reconnue.": "The switch sign-in page was not recognized.",
  "Envoi refusé : lecture seule.": "Send refused: read only.",
  "Page du switch injoignable.": "Switch page unreachable.",
  "Cette cible est déjà suivie.": "This target is already watched.",
  "Nom de dossier : 1 à 48 caractères.": "Folder name: 1 to 48 characters.",
  "40 dossiers maximum.": "40 folders maximum.",
  "Ce dossier existe déjà.": "This folder already exists.",
  "Dossier introuvable.": "Folder not found.",
  "Déjà dans ce dossier.": "Already in this folder.",
  "40 adresses maximum dans ce dossier.": "40 addresses maximum in this folder.",
  "Port : un nombre entre 1 et 65535.": "Port: a number from 1 to 65535.",
  "Indiquez l'identifiant.": "Enter the user name.",
  "40 connexions maximum dans ce dossier.": "40 connections maximum in this folder.",
  "Cet outil s'ouvre depuis le programme Windows.": "This tool opens from the Windows program.",
  "La suppression se fait depuis le programme Windows.": "Deletion is done from the Windows program.",
  "La lecture des switchs se fait depuis le programme Windows.": "Switches are read from the Windows program.",
  "Le terminal SSH s'ouvre depuis le programme Windows.": "The SSH terminal opens from the Windows program.",
  "Plage invalide.": "Invalid range.",
  "Cette adresse privée n'est pas joignable depuis le serveur hébergé.": "This private address is not reachable from the hosted server.",
  "Nom introuvable.": "Name not found.",
  "Début de plage invalide.": "Invalid range start.",
  "Fin de plage invalide.": "Invalid range end.",
  "512 adresses maximum.": "512 addresses maximum.",
  "100 cibles maximum par mesure.": "100 targets maximum per measurement.",
  "Hôte invalide.": "Invalid host.",
  "Action impossible.": "Action failed.",
  "Connexion impossible.": "Connection failed.",
  "Export impossible.": "Export failed.",
  "Les lecteurs n'ont pas pu être lus.": "The drives could not be read.",
  "Choisis une plage, ou le sous-réseau de ce poste.": "Choose a range, or this PC's subnet.",
  "Ces équipements sont déjà dans Sondes.": "These devices are already in Probes.",
  "Aucune perte sur les cibles choisies dans cette fenêtre.": "No loss on the chosen targets in this window.",
  "Simultanée": "Simultaneous",
  "Isolée": "Isolated",
  "Partielle": "Partial",
  "Aucune": "None",
};

function plain(value: string): string {
  return value.replaceAll("’", "'").replaceAll("‘", "'");
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("fr");

  useLayoutEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "fr") setLangState(saved);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    setLangState(next);
  }, []);

  const value = useMemo<I18nValue>(() => {
    const t = (fr: string, en: string) => (lang === "en" ? en : fr);
    const msg = (message: string) => {
      if (lang !== "en" || !message) return message;
      const known = MESSAGES[plain(message)];
      if (known) return known;
      const capacity = /^(\d+) cibles : augmentez le nombre pour en ajouter\.$/.exec(plain(message));
      if (capacity) return `${capacity[1]} targets: raise the limit to add more.`;
      const many = /^(\d+) équipement(s)? suivi(s)? dans Sondes\.?( .*?)?$/.exec(message);
      if (many) return message.replace("équipement", "device").replace("suivi", "watched").replace("Sondes", "Probes").replace("déjà présent", "already there");
      const followed = /^(.+) est suivie dans Sondes\.$/.exec(message);
      if (followed) return `${followed[1]} is now watched in Probes.`;
      const already = /^(.+) est déjà suivie dans Sondes\.$/.exec(message);
      if (already) return `${already[1]} is already watched in Probes.`;
      return message;
    };
    return { lang, setLang, t, msg, locale: lang === "en" ? "en-GB" : "fr-FR" };
  }, [lang, setLang]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(Ctx);
  if (!value) throw new Error("useI18n outside provider");
  return value;
}
