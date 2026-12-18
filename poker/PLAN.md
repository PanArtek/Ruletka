# Poker online: plan i stan prac

Texas Hold'em No-Limit dla jednej ekipy znajomych. Tylko wirtualne żetony, bez prawdziwych pieniędzy.

## Zakres (sztywny)

- Jeden stół, cash game, 2-9 graczy, ciemne 5/10, wejście 1 000 żetonów, dolewka przy pustym stosie.
- Konta graczy, historia rozdań, ranking.
- Poza zakresem: turnieje, wiele stołów, lobby, czat, płatności.

## Stan na 18.12.2026

Gotowe (etap 1):

- `poker/engine.mjs`: silnik gry bez zależności (Node, Deno, przeglądarka). Rozdawanie, licytacja, minimalne przebicia, all-in, pule boczne, zwrot niesprawdzonego zakładu, podział puli, ocena układów, dolewka, wstanie od stołu, limit czasu.
- `viewFor(table, playerId)`: widok dla gracza bez talii i cudzych kart. Serwer wysyła graczom tylko to.
- `poker/engine.test.mjs`: 13 testów, w tym 30 000 losowych rozdań (zgodność żetonów, brak zapętleń, odrzucanie złych ruchów) i ocena wszystkich 2 598 960 pięciokartowych rąk.

Uruchomienie testów:

```
node --test poker/engine.test.mjs
```

Nie ma jeszcze: serwera, kont, ekranu stołu. W pokera nie da się zagrać.

## Dlaczego serwer

Ruletka trzyma stan w przeglądarce gospodarza. W pokerze gospodarz widziałby karty wszystkich, więc stan musi leżeć na serwerze, a każdy gracz dostaje tylko swój widok.

## Architektura docelowa (Supabase, darmowy plan)

- Auth: logowanie linkiem na e-mail albo anonimowe konto z ksywą (do decyzji).
- Postgres: tabele `tables` (pełny stan stołu jako JSON, dostęp tylko dla roli serwisowej), `hands` (historia rozdań), `players` (ksywa, bilans, dolewki).
- Edge Function `poker-action`: jedyna droga zmiany stanu. Wczytuje stół z blokadą wiersza, woła `act()` / `startHand()` z silnika, zapisuje, rozsyła widoki.
- Realtime Broadcast: po każdym ruchu jedna wiadomość na gracza z jego `viewFor()` (kanał prywatny na gracza, autoryzacja Realtime).
- Limit czasu na ruch: `timeout()` wołane przez funkcję przy kolejnym żądaniu albo przez pg_cron.
- Front: statyczna strona w tym repo (jak ruletka), ten sam styl (sukno, mosiądz, Bodoni Moda).

Klucze: `SUPABASE_URL` i klucz anon w kodzie frontu (są publiczne z założenia). Klucz serwisowy tylko w sekretach Edge Functions, nigdy w repo.

## Etapy

1. Silnik z testami. Zrobione.
2. Supabase: schemat, polityki RLS, Edge Function, test integracyjny dwóch graczy na prawdziwym projekcie.
3. Ekran stołu na telefon: miejsca, karty, pula, przyciski pas / czekam / sprawdzam / przebijam z suwakiem, zegar ruchu.
4. Historia rozdań i ranking. Licznik zużycia wiadomości Realtime w menu.
5. Opcjonalnie: przepiąć ruletkę z publicznych przekaźników MQTT na ten sam projekt Supabase.

## Limity darmowego planu Supabase (sprawdzone 18.12.2026 w cenniku)

- 2 mln wiadomości Realtime i 500 tys. wywołań funkcji miesięcznie, 200 połączeń naraz, 500 MB bazy.
- Projekt usypia po 7 dniach bez ruchu (budzenie ręcznie w panelu), najwyżej 2 aktywne projekty.
- Szacunek zużycia: ok. 50 tys. wiadomości i 5-6 tys. wywołań na wieczór (8 graczy, 3 godziny). Przy codziennej grze ok. 1,5 mln wiadomości miesięcznie, czyli 75% limitu. Dlatego: jedna wiadomość na ruch na gracza, bez dodatkowych komunikatów.

## Ryzyka

- Prawo: urządzanie gier hazardowych przez internet jest w Polsce objęte monopolem państwa. Tylko wirtualne żetony, żadnych rozliczeń pieniężnych w aplikacji.
- Zakres łatwo się rozrasta (turnieje, wiele stołów). Trzymać się listy wyżej.
- Rozłączenia w trakcie rozdania: gracz offline dostaje `timeout()` (czeka albo pasuje), stół gra dalej.
