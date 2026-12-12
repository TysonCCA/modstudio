# MOD STUDIO

FiveM-Mods, ein animiertes Creator Studio, eigene Anmeldung, echte Datei-Uploads und ein Discord-Bot für den zugehörigen Server.

- **Webseite:** https://tysoncca.github.io/modstudio/
- **Creator Studio:** https://modstudio-discord.onrender.com/login
- **Community:** https://discord.gg/4xsXZFhyDQ

## Architektur

GitHub Pages stellt die öffentliche Oberfläche bereit. Sie lädt den aktuellen Katalog aus dem Render-Backend. Veröffentlichungen erfordern keinen manuellen Git-Commit mehr. `catalog.json` bleibt ein optionaler Export für den ausdrücklich gekennzeichneten Offline-Fallback; ein erfolgreicher leerer Livekatalog wird niemals durch alte Einträge ersetzt.

Das Render-Backend betreibt Anmeldung, Entwürfe, Upload-Freigaben und Discord. Neon Postgres speichert Entwürfe, Einstellungen und Dateizuordnungen. Ein privater S3-kompatibler Neon-Bucket speichert die Dateien dauerhaft. Die Daten bleiben bei Serverneustarts erhalten; Anmeldesitzungen enden bei einem Neustart.

| Bereich | Dateien |
| --- | --- |
| Öffentliche Sammlung und Vergleich | `index.html`, `site.js`, `site.css`, `compare.html` |
| Eigene Anmeldung | `login.html`, `login.js`, `login.css` |
| Creator Studio und Uploads | `studio.html`, `studio.js`, `advanced.js`, `uploads.js`, `style.css` |
| Server und Dateiverarbeitung | `backend.mjs`, `workspace.mjs`, `object-storage.mjs` |
| Datenbank | `repository.mjs`, `migrations/001-storage.sql` |
| Discord-Verbindung und Slash-Befehl | `discord-bot.mjs` |
| Transport und lokale Vorschau | `live-api.js`, `demo-api.js` |
| Export und Deployment | `catalog-export.js`, `render.yaml` |

## Dateien hochladen und veröffentlichen

1. Im Creator Studio anmelden und einen Mod-Entwurf erstellen.
2. Unter **Medien & Links** Dateien hineinziehen oder auswählen. ZIP, RAR, 7z, FiveM-Dateien und weitere Dateitypen werden als Downloads gespeichert. Archive werden weder ausgeführt noch entpackt.
3. Bis zu **20 Anhänge pro Release**, standardmäßig jeweils höchstens **1 GiB (1.024 MiB)**, hinzufügen. Das Studio zeigt das vom Server konfigurierte Limit an. Eine Datei als Hauptdownload wählen. Für Banner und Vergleich sind PNG, JPEG, WebP und GIF zulässig.
4. Warten, bis der Server den Abschluss bestätigt. Die Prozentanzeige beschreibt die tatsächliche Übertragung; 100 % Übertragung allein gilt noch nicht als erfolgreicher Upload.
5. Entwurf speichern. Dateien können in der Mediathek gesucht und wiederverwendet werden. Verwendete Dateien lassen sich nicht versehentlich löschen.
6. Die Katalog-Veröffentlichung aktivieren und speichern. Der Mod erscheint beim nächsten Laden/Aktualisieren auf der öffentlichen Seite. Zum Zurückziehen deaktivieren und erneut speichern.

Der Browser lädt über signierte URLs direkt in den Objektspeicher; Upload-Freigaben gelten zwei Stunden und die Übertragung darf bis zu zwei Stunden dauern. Große Dateien laufen nicht durch den Arbeitsspeicher des Render-Backends. Das Backend kontrolliert die Größe, den Medientyp und bei Bildern sowie ZIP/RAR die ersten 32 Bytes für die Dateisignatur. Danach kopiert der Objektspeicher die Datei unter einen endgültigen Schlüssel. Eine noch gültige Upload-URL kann damit eine bereits übernommene Datei nicht überschreiben. Diese Prüfung ist keine Virenprüfung und kein Nachweis der Funktionsfähigkeit eines FiveM-Mods.

Stabile Downloadlinks haben die Form `/files/<id>`. Solange eine Datei nur zu privaten Entwürfen gehört, benötigt der Abruf eine Creator-Sitzung. Eine Veröffentlichung auf der Webseite oder in Discord gibt die zugehörigen Dateien frei. Discord-Freigaben bleiben erhalten, damit bestehende Nachrichten nicht plötzlich defekte Medien bekommen. Der eigentliche Speicher bleibt privat; Downloads werden mit kurzlebigen signierten GET-URLs ausgeliefert.

Bei unterbrochenen Uploads bleiben unvollständige Einträge in der Mediathek erkennbar. Wurde eine Datei vollständig übertragen und nur die Bestätigung unterbrochen, lässt sie sich dort mit **Upload abschließen** nachträglich prüfen und speichern, auch nach einer erneuten Anmeldung. Die Aktion wiederholt nur die Abschlussprüfung, ohne die Datei erneut zu übertragen. Für eine unterbrochene Dateiübertragung selbst muss die Datei erneut ausgewählt und hochgeladen werden; fortgesetzte Multipart-Uploads nach einem Browser-Neustart sind noch nicht implementiert.

Für einen brauchbaren Vorher-Nachher-Vergleich sollten beide Bilder denselben Bildausschnitt und dasselbe Seitenverhältnis zeigen. Die Illustrationen auf der Startseite sind kein Benchmark.

## Bestehende Browser-Entwürfe übernehmen

Die bisherige lokale Vorschau verwendet weiterhin `mod-studio-pages-demo-v1`. Alte Daten werden nicht still überschrieben oder automatisch veröffentlicht. Das Studio bietet einen ausdrücklichen Import und eine Sicherung der Browserdaten an. Beim Import entstehen neue, unveröffentlichte Server-Entwürfe. Der ursprüngliche Browserbestand bleibt erhalten. Ein Workspace-Export enthält Metadaten und Links, nicht die Binärdateien aus dem Objektspeicher.

Auf GitHub Pages ist `studio.html` weiterhin eine gekennzeichnete lokale Vorschau. Echte Uploads und der serverseitige Login stehen unter der Render-Adresse bereit.

## Discord einrichten und benutzen

Die Umgebung muss `DISCORD_APPLICATION_ID`, `DISCORD_GUILD_ID` und den passenden `DISCORD_BOT_TOKEN` enthalten. Im Studio unter **Discord** die Verbindung prüfen und den dort angebotenen offiziellen Einladungslink verwenden. Die Einladung ist auf den vorgesehenen Server eingeschränkt und fordert Kanalansicht, Nachrichten, eingebettete Links und Dateianhänge an. Administratorrechte sind nicht erforderlich.

Der Status prüft die Bot-Identität, Mitgliedschaft im Server und effektive Kanalrechte einschließlich Rollen- und Kanalüberschreibungen. Ein vorhandener Token allein wird nicht als funktionierende Verbindung angezeigt. Der Publisher prüft Identität und Zielkanal unmittelbar vor dem Senden erneut. Eine andere Bot-Anwendung wird abgewiesen.

Der Gateway-Client verwendet ausschließlich den normalen Guilds-Intent. Message Content, Mitgliederlisten und Presence-Intents sind nicht erforderlich. Nach erfolgreicher Verbindung richtet er den einzelnen Befehl `/modstudio` mit folgenden Unterbefehlen auf dem konfigurierten Server ein:

- `/modstudio mods` öffnet die öffentliche Sammlung.
- `/modstudio status` prüft die Verbindung.
- `/modstudio hilfe` erklärt den Ablauf.

Antworten auf diese Befehle sind nur für den Aufrufenden sichtbar. Normale Kanalnachrichten werden ausdrücklich aus dem angemeldeten Studio veröffentlicht. Automatische Erwähnungen sind ausgeschaltet. Bestehende, nicht zu ModStudio gehörende Befehle werden beim Einrichten nicht gelöscht.

Nachrichten verwenden Discord Components V2, inklusive Medien, Textblöcken und Links. Die Vorschau nähert das Layout an; Discord bestimmt die endgültige Darstellung. Für Nachrichten gelten die Discord-Limits. Bereits gesendete Nachrichten bearbeiten, Tickets, geplante Sends und rollenabhängige Downloads sind nicht Bestandteil dieser Version.

## Betrieb und Grenzen

Der bestehende Render-Dienst verwendet den Free-Tarif. Dieser kann bei Inaktivität schlafen und neu starten. Damit ist eine durchgehend sichtbare Online-Präsenz des Bots nicht zugesichert. Für einen dauerhaft laufenden Discord-Bot ist ein entsprechend dauerhaft betriebener Dienst nötig. Externe Dienste und Netzausfälle verhindern grundsätzlich eine ehrliche 100-%-Verfügbarkeitsgarantie.

Neon Free bietet laut Anbieter zum 12. Dezember 2026 unter anderem 5 GB Objektspeicher pro Projekt und 5 GB ausgehenden Transfer pro Monat über alle Produkte. Diese Kontingente sind keine unbegrenzte Download-Flatrate. Behalte die Nutzung im Provider-Dashboard im Blick. Die App erlaubt standardmäßig 1 GiB pro Datei; das Gesamtbudget bleibt davon getrennt. Bei der endgültigen Übernahme existieren temporär sowohl die hochgeladene als auch die kopierte Datei. Plane entsprechend freien Speicher ein.

Quellen: [Render Free](https://render.com/docs/free), [Neon Preise](https://neon.com/pricing), [Neon S3-Kompatibilität](https://neon.com/docs/storage/s3-compatibility), [Discord Berechtigungen](https://docs.discord.com/developers/topics/permissions).

## Entwicklung und Deployment

Node.js 22 oder neuer. Abhängigkeiten sind mit `package-lock.json` festgelegt.

```bash
npm ci
npm test
npm start
```

Konfiguration ausschließlich über die Prozessumgebung bzw. das Secret-Management des Hosts. `.env.example` dokumentiert die Namen; sie enthält keine Zugangsdaten. Node lädt eine `.env` nicht automatisch: lokal bei Bedarf `node --env-file=.env backend.mjs` verwenden. Secrets gehören niemals in dieses öffentliche Repository oder den Browser.

| Variable | Verwendung |
| --- | --- |
| `ADMIN_USER`, `ADMIN_PASSWORD` | Creator-Anmeldung; Passwort mindestens 16 Zeichen |
| `DATABASE_URL` | Gepoolte Postgres-Verbindung für Anwendungsabfragen |
| `DATABASE_URL_UNPOOLED` | Direkte Verbindung für versionierte, idempotente Migrationen |
| `AWS_ENDPOINT_URL_S3`, `AWS_REGION` | Regionaler Objektspeicher-Endpunkt |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET` | Auf ModStudio begrenzter Speicherzugang |
| `MAX_UPLOAD_BYTES` | Maximale Dateigröße als ganze Bytezahl; Standard `1073741824` (1 GiB). Gilt für Anzeige, Upload-Freigabe und Abschlussprüfung. |
| `DISCORD_APPLICATION_ID`, `DISCORD_GUILD_ID`, `DISCORD_BOT_TOKEN` | ModStudio-Bot und genau ein Server |
| `PUBLIC_ORIGIN` | HTTPS-Origin des Creator-Backends |
| `CATALOG_ORIGIN` | Erlaubte Origin der öffentlichen Webseite |
| `PUBLIC_SITE_URL` | Vollständige Adresse der Sammlung |
| `PORT` | Serverport, Standard 3000 |

`render.yaml` verwaltet den bestehenden Dienst `modstudio-discord`: `npm ci --omit=dev && node --check backend.mjs`, anschließend `node backend.mjs`, Zustandsroute `/health`. Der Server bindet an `0.0.0.0`. Beim Start/ersten Datenzugriff werden fehlende Tabellen idempotent angelegt; produktive Daten werden nicht durch Beispieldaten ersetzt. Die Speicherinitialisierung prüft den Bucket und beschränkt Browser-CORS auf die konfigurierten Origins.

## Anmeldung und Prüfung

Sitzungscookies sind HttpOnly und SameSite=Lax sowie auf HTTPS Secure. Eine Anmeldung gilt maximal 12 Stunden. Mutationen benötigen einen Sitzungsschlüssel gegen CSRF und eine zulässige Origin. Fehlversuche und Requestgrößen sind begrenzt. Ein Speicherfehler wird sichtbar gemeldet, statt eine nur lokal gespeicherte Änderung als Servererfolg auszugeben.

`npm test` prüft Anmeldung, CSRF, Sitzungsablauf, Uploadgrenzen, Formatprüfung, unveränderliche Dateiübernahme, private/öffentliche Zugriffe, serverseitige Dateiverknüpfungen, Browser-Abbrüche, Datenpersistenzverträge, Bot-Identität, Kanalrechte und Wiederverbindung. Discord-Tests verwenden ausschließlich simulierte Antworten und versenden keine echten Nachrichten. Reale Uploads und Downloads müssen nach einem Providerwechsel zusätzlich im Browser geprüft werden.
