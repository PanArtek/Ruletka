# Ruletka

Ruletka online dla zabawy: jeden stół, każdy gra ze swojego telefonu. Żetony są wirtualne, bez prawdziwych pieniędzy.

## Jak grać

1. Gospodarz wchodzi na stronę, wpisuje ksywę i klika **Załóż stół**.
2. Wysyła reszcie link (przycisk z kodem stołu u góry).
3. Każdy dostaje 1 000 żetonów. Pierwszy postawiony żeton startuje zegar zakładów.
4. Koło kręci się u wszystkich jednocześnie, wypłaty liczą się same.

Zasady: ruletka europejska (jedno zero). Numer 35:1, tuzin i kolumna 2:1, kolor / parzyste / 1-18 / 19-36 1:1.
Bankrut bierze dolewkę (+1 000), a dolewki widać w tabeli wyników.

## Jak to działa

- Strona jest statyczna (HTML, CSS, JS), bez budowania i bez bazy danych.
- Stan stołu trzyma przeglądarka gospodarza. Wiadomości między graczami idą przez trzy publiczne przekaźniki MQTT po WebSocket (Eclipse na porcie 443, EMQX, HiveMQ) jednocześnie, więc gra działa, dopóki gracz i gospodarz mają wspólny choć jeden.
- Stół działa, dopóki gospodarz ma otwartą kartę. Po odświeżeniu strony gospodarz i gracze wracają na swoje miejsca.
- Losowanie: `crypto.getRandomValues`, równe szanse dla 0-36, wynik powstaje dopiero po zamknięciu zakładów.
- Przekaźniki są publiczne: nie przesyłaj tędy niczego poza zabawą (lecą tam tylko ksywy i zakłady).

## Uruchomienie lokalne

```
python3 -m http.server 8080
```

i otwórz http://localhost:8080
