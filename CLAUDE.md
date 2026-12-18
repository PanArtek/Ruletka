# Gry dla ekipy od pokera

Repo: statyczna strona na Vercel (projekt `ruletka-po-pokerze`, produkcja z gałęzi `main`, adres https://ruletka-po-pokerze.vercel.app).

## Co tu jest

- `index.html`, `style.css`, `app.js`: ruletka online. Stan stołu trzyma przeglądarka gospodarza, wiadomości idą przez publiczne przekaźniki MQTT po WebSocket (`vendor/paho-mqtt-min.js`). Bez budowania, bez bazy.
- `poker/`: poker Texas Hold'em w budowie. Stan i plan: `poker/PLAN.md`. Zacznij od niego.

## Zasady pracy

- Tylko wirtualne żetony. Żadnych płatności ani rozliczeń pieniężnych.
- Teksty w interfejsie po polsku, bez długich myślników.
- Każda zmiana w `poker/engine.mjs` musi przejść `node --test poker/engine.test.mjs`.
- Ruletka działa na produkcji: nie zmieniaj `main` bez testu. Pracuj na gałęzi `poker`.
- Lokalny podgląd: `python3 -m http.server 8080`.
- Klucz serwisowy Supabase nigdy nie trafia do repo.
