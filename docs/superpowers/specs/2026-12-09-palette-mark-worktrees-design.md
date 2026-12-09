# Zaznaczanie wielu worktree w ⌘P

Data: 2026-12-09. Prośba użytkownika: zaznaczanie wielu worktree naraz przez Shift + kliknięcie i Shift + ↑/↓;
sposób wykonania do wyboru.

## Jak działa

- Zaznaczyć można tylko wiersz pojedynczego worktree. Repo główne, zwinięta grupa scalonych, wiersze GitHuba
  i akcje leżą w zakresie, ale nie są zaznaczane.
- ⇧↑ / ⇧↓ przesuwa wybrany wiersz i zaznacza worktree od wiersza, na którym Shift zaczął (początek zakresu),
  do bieżącego. Zawrócenie zmniejsza zakres. Na pierwszym i ostatnim wierszu zakres się zatrzymuje (bez zawijania,
  które robią zwykłe strzałki).
- ⇧ + kliknięcie robi to samo do klikniętego wiersza i niczego nie otwiera; kolejne ⇧ + kliknięcie przesuwa koniec
  zakresu, nie początek. Shift przy wciśnięciu przycisku nie zaznacza tekstu listy.
- Zwykła strzałka, wpisanie tekstu albo Esc odznaczają. Pierwszy Esc tylko odznacza, paleta zamyka się na drugim;
  stopka pokazuje „zaznaczone: N”, a przy esc „odznacz”.
- ↵ przy zaznaczonych otwiera kafelek dla każdego (oprócz tych w trakcie usuwania). ⌘↵ (autostart) działa jak
  dotąd na wybranym wierszu.
- ⌘⌫ przy zaznaczonych zadaje jedno pytanie o wszystkie: każdy z gałęzią, zmianami, commitami i rozmiarem; przy
  zmianach te same przyciski co dla jednego („Odłóż zmiany i usuń” na Enter, „Usuń razem ze zmianami” kliknięciem).
  Stan zaznaczonych jest czytany na nowo przed pytaniem. Worktree z otwartym kafelkiem albo sesją jest pominięty
  z ostrzeżeniem, reszta idzie dalej. Esc w oknie zostawia zaznaczenie; to, co trafiło do kolejki, jest odznaczane.
- Gałąź scalona w całości znika ze swoim worktree, pozostałe zostają (jak przy usuwaniu pojedynczym).

## Rozważone i odrzucone

- ⌘ + kliknięcie do zaznaczania pojedynczych: nie było w prośbie.
- Zaznaczanie zwiniętej grupy jako całości: grupa ma już własne ⌘⌫ dla wszystkich scalonych.
- Zabijanie sesji przy ⌘⌫ na zaznaczonych (jak dla jednego wiersza): zbyt łatwo zamknąć kilka pracujących sesji naraz.

## ← i → zwijają drzewo

Gdy nic nie jest wpisane (lista jest drzewem), ← i → bez klawiszy modyfikujących działają jak w drzewie plików:
na repo ← chowa jego worktree (wiersz pokazuje ▸ i „worktree: N”), → je pokazuje (▾); na zwiniętej grupie scalonych
→ ją rozwija, ← zwija, a na zwiniętej zwija całe repo; na wierszu worktree ← zwija to, w czym leży (grupę, inaczej
repo) i przenosi wybór na ten wiersz. Z wpisanym tekstem albo z modyfikatorem strzałki zostają dla pola tekstowego.
Zwinięcie trwa do zamknięcia palety, jak rozwinięcie grupy scalonych.
