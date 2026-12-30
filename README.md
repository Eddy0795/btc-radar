# BTC Radar

Web-App mit den wichtigsten Stimmungsdaten für Bitcoin auf einer gemeinsamen Zeitachse: Kurs, Funding Rate, ETF-Zu- und Abflüsse, Fear & Greed Index.

## Einrichten

1. **Settings → Pages → Source:** „GitHub Actions“ wählen.
2. **ETF-Schlüssel hinterlegen:** Settings → Secrets and variables → Actions → New repository secret
   - `SOSOVALUE_API_KEY` (Antrag über https://sosovalue.com/developer/dashboard) **oder**
   - `COINGLASS_API_KEY` (kostenpflichtig, hat Vorrang, wenn beide gesetzt sind)
3. **Actions → „Daten aktualisieren“ → Run workflow.** Danach läuft er alle 2 Stunden von selbst (GitHub lässt geplante Läufe bei hoher Last manchmal aus).

Ohne ETF-Schlüssel funktioniert alles andere trotzdem. Schlüssel nie in den Code schreiben.

## Datenquellen

| Daten | Quelle | Schlüssel |
|---|---|---|
| Kurs | Kraken | nein |
| Funding, Verlauf und aktuell | OKX, Bitget, Deribit, Hyperliquid | nein |
| Funding, aktuell | Binance, Bybit: im Browser direkt, sonst über Hyperliquid (`predictedFundings`), da beide US-Server und damit GitHub Actions sperren | nein |
| Spot-Volumen 24 h, Umlaufmenge | Alternative.me, ersatzweise CoinGecko | nein |
| Fear & Greed | Alternative.me (Quellenangabe Pflicht) | nein |
| ETF-Flows | SoSoValue oder CoinGlass | ja |

Alle Funding-Raten sind auf 8 Stunden umgerechnet. Das 4-Stunden-Diagramm behält diese Einheit: OKX und Bitget zahlen alle 8 Stunden, ihre Rate füllt deshalb zwei Felder, Deribit und Hyperliquid liefern Stundenwerte. Der Verlauf ist das einfache Mittel der Börsen mit Verlaufsdaten. Er wächst mit jedem Lauf in `data/market.json`.

`data/market.json` ist bei einem öffentlichen Repo für alle lesbar. Prüfe vorher, ob dein ETF-Datentarif das erlaubt.

## Anpassen

Die Schwellen für die Einordnungstexte stehen oben in `app.js` unter `LIMITS`.

## Lokal

`npm test`, `npm run fetch`, danach z. B. `npx serve`.
