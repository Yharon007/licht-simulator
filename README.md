# Licht-Simulator

Web-App fürs Handy: berechnet aus mehreren Fotos einer Miniatur die Ausrichtung
der Flächen (Photometric Stereo) und zeigt, wo beim Bemalen Highlights und
Schatten hinkommen. Alles läuft auf dem Gerät, es werden keine Bilder hochgeladen.

- `npm install`: einmalig einrichten
- `npm run dev`: lokal starten
- `npm test`: Genauigkeit an einer künstlichen Kugel prüfen
- `python3 scripts/uebungsfigur.py`: Fotos der Übungsfigur neu erzeugen (numpy, pillow)
- `npm run build`: fertige App in `dist/` erzeugen

Jede Änderung auf `main` wird getestet und auf GitHub Pages veröffentlicht.
