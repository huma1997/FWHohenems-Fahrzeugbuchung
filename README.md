# Fahrzeugbuchung | Feuerwehr Hohenems

Webanwendung zur Reservierung des Fuhrparks. Die Oberfläche und REST-API laufen gemeinsam im Node.js-Container; PostgreSQL speichert Fahrzeuge und Buchungen.

## Start

Voraussetzung: Docker mit Docker Compose.

```sh
docker compose up --build -d
```

Die Anwendung ist anschliessend unter [http://localhost:8080](http://localhost:8080) erreichbar. Beim ersten Start werden die Fahrzeuge aus `db/init.sql` angelegt.

Vor dem Start Manager-Zugang und Sitzungsschlüssel in `.env` setzen. Sichere Zufallswerte lassen sich mit `openssl rand -hex 32` erzeugen:

```dotenv
MANAGER_USERNAME=fuhrparkmanager
MANAGER_PASSWORD=<sicheres-passwort>
SESSION_SECRET=<zufallsschluessel>
POSTGRES_PASSWORD=<eigenes-datenbankpasswort>
APP_PORT=8080
COOKIE_SECURE=false
```

Für Betrieb hinter HTTPS `COOKIE_SECURE=true` setzen. Ohne gesetztes Manager-Passwort bleibt die Manager-Anmeldung deaktiviert.

## Funktionen

- Verfügbarkeit der Fahrzeuge für den gewählten Zeitraum prüfen
- Buchungsanfragen mit Ansprechperson und Einsatzzweck erstellen; der Status ist standardmässig **Angefragt**
- Manager-Anmeldung mit zeitlich begrenzter, signierter Sitzung und Login-Drosselung
- Anfragen genehmigen oder ablehnen; erst genehmigte Buchungen reservieren ein Fahrzeug
- Überschneidungen genehmigter Buchungen werden durch eine PostgreSQL-Zeitbereichssperre verhindert
- Bestehende bestätigte Buchungen werden beim Start automatisch als genehmigt übernommen

Die Datenbank liegt im persistenten Docker-Volume `postgres_data`. `docker compose down` lässt die Daten erhalten. `docker compose down -v` löscht das Volume samt Buchungsdaten.

Die Anwendung verwendet einen einzelnen Manager-Zugang aus den Umgebungsvariablen. Zugangsdaten nicht in Versionskontrolle einchecken; für produktiven Betrieb zusätzlich HTTPS aktivieren.

## API

- `GET /api/health` – Datenbankverbindung prüfen
- `GET /api/vehicles?start_at=…&end_at=…` – Fahrzeuge samt Verfügbarkeit
- `GET /api/bookings` – Genehmigte Buchungen
- `POST /api/bookings` – Anfrage mit Status `requested` erstellen
- `GET /api/auth/session`, `POST /api/auth/login`, `POST /api/auth/logout` – Manager-Sitzung
- `GET /api/manager/bookings` – Anfragen und genehmigte Buchungen (Manager)
- `PATCH /api/manager/bookings/:id` – Anfrage genehmigen oder ablehnen (Manager)
- `DELETE /api/bookings/:id` – Buchung stornieren (Manager)