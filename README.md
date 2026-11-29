# Pitwall

Orari e classifiche di **Formula 1**, **MotoGP** (con Moto2 e Moto3) e **Superbike** in un'unica web app, senza notizie, video o pubblicità.
Pensata per l'iPhone (si installa nella schermata Home), funziona anche su computer.

> App personale e **non ufficiale**: non ha legami con Formula 1, FIA, Dorna Sports, MotoGP o WorldSBK.

## Funzioni

- **Prossimi**: le sessioni di questa settimana (da oggi a domenica) di tutti i campionati insieme, in ordine di orario; quelle di oggi restano visibili anche dopo la fine.
- **Gare**: il weekend in corso o il prossimo, con gli orari nel tuo fuso, la prossima sessione in evidenza e la classifica di ogni sessione. Il calendario della stagione mostra tutti i round con i vincitori.
- **Mondiale**: piloti, costruttori e (per MotoGP, Moto2, Moto3) squadre, con il distacco dal primo. Il Mondiale costruttori MotoGP è calcolato dal robot come da regolamento: in ogni gara e sprint ogni casa prende i punti del suo pilota meglio piazzato.
- **Filtro sessioni**: mostra solo prove libere, qualifiche, sprint e/o gare.
- **Fine stagione**: in Gare il campione e quando riparte la stagione successiva; in Prossimi la data di ripartenza di ogni campionato. La stagione nuova prende il posto della vecchia 14 giorni prima del primo weekend.
- **Circuiti**: sagoma, dati tecnici e descrizione da Wikipedia, toccando il nome del circuito.
- **Meteo**: nei weekend entro 7 giorni, previsioni per giorno e all'ora di ogni sessione (Open-Meteo).
- **Classifiche di sessione**: distacco dal primo o da chi precede, giro più veloce, ritirati; in F1 anche posizioni guadagnate e tempi Q1–Q3.
- **Mondiale**: andamento dei primi quattro, chi è ancora in corsa per il titolo, campione già matematico in oro, vittorie e podi, scheda di ogni pilota.
- **Offline**: installata sulla schermata Home si apre anche senza rete, con gli ultimi dati scaricati.
- **Tema** chiaro, scuro o automatico.
- **Accessibile**: buoni contrasti, testo che segue le impostazioni del telefono, supporto a VoiceOver.

## Indirizzi

Ogni schermata ha il suo indirizzo: si può ricaricare, condividere o salvare, e il tasto indietro (anche lo swipe su iPhone) torna alla schermata prima.

| Indirizzo | Schermata |
|---|---|
| `#/prossimi` | Prossimi |
| `#/gare/motogp` · `#/gare/motogp/2026-VAL` | Weekend attuale o un weekend preciso |
| `#/gare/motogp/2026-VAL/RAC` | Classifica di una sessione |
| `#/circuito/motogp/2026-VAL` | Scheda del circuito |
| `#/mondiale/motogp` · `#/mondiale/motogp/teams` | Mondiale (piloti, squadre, costruttori) |
| `#/pilota/motogp/Marc%20Marquez` | Risultati di un pilota gara per gara |

Campionati: `f1`, `motogp`, `moto2`, `moto3`, `sbk`.

## Come funziona

| Campionato | Fonte dati | Come arrivano |
|---|---|---|
| Formula 1 | [Jolpica](https://github.com/jolpica/jolpica-f1) e [OpenF1](https://openf1.org) | L'app li scarica direttamente |
| MotoGP, Moto2, Moto3 | Servizi di motogp.com | Robot su GitHub Actions ogni 15 minuti → `data/` |
| Superbike | Servizi di worldsbk.com | Robot su GitHub Actions ogni 15 minuti → `data/` |

I siti MotoGP e WorldSBK non permettono al browser di leggere i loro dati da un altro sito (CORS), quindi un robot
([`scripts/update-data.mjs`](scripts/update-data.mjs)) li scarica e li salva nella cartella `data/` del repository.
L'app li legge come file del proprio sito.

Nessuna dipendenza, nessun build: HTML, CSS e JavaScript semplici.

```
index.html            Pagina unica
sw.js                 Service worker: apre l'app anche offline
css/style.css         Grafica
js/core/              Configurazione, utilità, cache
js/api/               Client dei servizi dati
js/series/            Un file per campionato
js/ui/views.js        Schermate
js/app.js             Avvio e navigazione
scripts/              Il robot (Node 18+) e i test (scripts/tests)
data/                 Creata dal robot, non modificarla a mano
```

## Usarla in locale

Serve un piccolo server locale (i browser non leggono i file di dati da una pagina aperta con doppio clic). Dalla cartella del progetto:

```bash
python3 -m http.server 8000      # poi apri http://localhost:8000
```

La cartella `data/` arriva con `git pull`.

Il robot si può lanciare anche dal computer con Node 18 o più recente:

```bash
node scripts/update-data.mjs
```

## Test

```bash
node --test scripts/tests/*.test.mjs
```

Controllano le funzioni del robot, la scelta della stagione, il calcolo dei campioni e il formato dei file in `data/`.
Su GitHub partono da soli a ogni modifica del codice; il controllo dei dati gira anche nel robot prima di ogni commit.

## Note

- Il robot salva in `data/status.json` quando ha girato e se ogni campionato è a posto; l'app lo usa per avvisare se i dati sono fermi. Lo stato si salva quando cambia qualcosa, e comunque ogni ora nei weekend di gara e ogni 12 ore nel resto del tempo (questo tiene attivo il repository anche d'inverno).
- I circuiti (sagome, dati tecnici, descrizioni) li prepara `scripts/build-circuits.mjs` in `data/circuits.json`, una volta al mese o a mano da **Actions → Aggiorna circuiti**. Le sagome vengono dall'archivio [f1-circuits](https://github.com/bacinger/f1-circuits) (MIT) o da OpenStreetMap (ODbL): tra i tratti di pista intorno al circuito lo script sceglie il giro chiuso con la lunghezza più vicina a quella ufficiale; se nessuno si avvicina, il circuito resta senza sagoma. Le descrizioni vengono da Wikipedia (CC BY-SA).
- Il robot fa un commit solo quando i dati cambiano. Prima di fare push delle tue modifiche, esegui `git pull --rebase`.
- GitHub sospende i workflow programmati dopo 60 giorni senza attività (succede nella pausa invernale): per riattivarlo vai su **Actions → Aggiorna dati → Enable workflow**.
- Il service worker (`sw.js`) prende sempre dalla rete i file dell'app, se risponde: le modifiche arrivano subito. Se aggiungi un file JavaScript o CSS, aggiungilo anche all'elenco `SHELL` in `sw.js`.
- I servizi di MotoGP e WorldSBK non sono API pubbliche documentate e possono cambiare senza preavviso: in quel caso va aggiornato solo `scripts/sources/`.

## Licenza e dati

Il codice è distribuito con licenza [MIT](LICENSE).
Le bandiere in `assets/flags/` vengono da [flag-icons](https://github.com/lipis/flag-icons) (licenza MIT, © Panayiotis Lipiridis).
I font [Geist](https://github.com/vercel/geist-font) e [Unbounded](https://github.com/googlefonts/unbounded) in `assets/fonts/` sono distribuiti con licenza SIL Open Font License 1.1 (testi in `assets/fonts/OFL-Geist.txt` e `assets/fonts/OFL-Unbounded.txt`).

La licenza **non copre i dati** in `data/` né quelli mostrati dall'app: appartengono ai rispettivi proprietari
(Formula One Group, Dorna Sports, WorldSBK) e alle fonti indicate sopra. Sono usati solo a scopo personale e non commerciale.
Nomi, loghi e marchi citati appartengono ai rispettivi titolari.
Se sei titolare di questi dati e vuoi che vengano rimossi, apri una [issue](https://github.com/RikicraftYT/Pitwall/issues).
