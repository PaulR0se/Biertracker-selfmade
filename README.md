# Biertracker

Ein digitaler Bierdeckel als Web-App: Bier antippen, Strich auf dem Deckel, und die Übersicht zeigt, wie viel du in letzter Zeit getrunken hast.

## Was die App kann

- **Eintragen** mit einem Tipp (0,33 l, 0,5 l, 1 l oder eigene Menge), mit Rückgängig. Frühere Biere lassen sich nachtragen, ändern und löschen, auf Wunsch mit Sorte.
- **Übersicht** für 7 Tage, 30 Tage und 12 Monate: Anzahl, Liter, Tage ohne Bier, Vergleich mit dem Zeitraum davor, Diagramm und Tabelle.
- **Teilen**: entweder die App selbst (jeder bekommt einen eigenen, leeren Bierdeckel) oder den eigenen Stand der letzten 30 Tage als Link.
- **Sicherung** als Datei speichern und auf einem anderen Gerät wieder laden.
- Läuft auf dem Handy wie eine App (Browsermenü, „Zum Home-Bildschirm“) und nach dem ersten Öffnen auch ohne Netz.

## Wo die Daten liegen

Es gibt keinen Server und keine Anmeldung. Einträge stehen nur im Browser des jeweiligen Geräts (`localStorage`). Das heißt auch:

- Handy und Laptop zählen getrennt. Übertragen geht mit der Sicherung.
- Wer die Browserdaten löscht, löscht die Einträge. Safari räumt Webseiten, die länger nicht benutzt werden, von selbst auf. Auf dem iPhone deshalb die App **zuerst** zum Home-Bildschirm hinzufügen und dann dort eintragen.
- „Stand teilen“ schreibt Name, Datum und Tagessummen in den Link selbst, hinter das `#`. Dieser Teil wird nicht an den Webserver übertragen. Wer den Link hat, kann den Stand lesen, und er lässt sich nicht zurückholen.

## Veröffentlichen mit GitHub Pages

1. Das Repository muss öffentlich sein (*Settings → General → Change visibility*) oder du brauchst GitHub Pro.
2. *Settings → Pages → Deploy from a branch*, den Branch mit der App und `/ (root)` wählen.
3. Nach etwa einer Minute ist die App unter `https://<benutzername>.github.io/Biertracker-selfmade/` erreichbar.

Es gibt keinen Build-Schritt. Jeder andere Webspace mit HTTPS funktioniert genauso: einfach die Dateien hochladen.

## Entwickeln

```sh
npm start   # http://localhost:8080
npm test    # Tests der Rechenlogik
```

| Datei | Inhalt |
| --- | --- |
| `logic.js` | Zeiträume, Statistik, Teilen-Link, Prüfung der Daten (ohne DOM, getestet) |
| `app.js` | Oberfläche und Speicher |
| `mat.js` | Zeichnet den Bierdeckel mit Strichliste |
| `sw.js` | Offline-Betrieb |

Neue Dateien, die offline gebraucht werden, gehören in die Liste in `sw.js`.

Schriften: Passion One und Barlow, beide unter der SIL Open Font License (Lizenztexte in `fonts/`).
