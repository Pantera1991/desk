# Podgląd pushu w oknie gita

## Po co

Przed wypchnięciem użytkownik chce zobaczyć, co wyjdzie: które commity i które pliki, jak w
PhpStormie (okno „Push Commits”). Dziś push z menu brancha wypycha od razu, bez podglądu.

## Cele

- Przycisk **Push** na górnym pasku okna gita, obok Fetch i ⟳. Nieaktywny, gdy HEAD nie jest na
  branchu, gdy trwa akcja albo gdy to nie repo.
- Push z menu pod prawym przyciskiem (bieżący branch) otwiera ten sam podgląd zamiast wypychać
  od razu (decyzja: Claude).
- Podgląd to okno dialogowe nałożone na okno gita (wybór użytkownika), tło przyciemnione,
  Esc i Anuluj zamykają:
  - **Lewa kolumna:** wiersz `dev → origin : dev` (remote i branch docelowy z upstreamu; bez
    upstreamu `feat/x → origin : feat/x` z dopiskiem „nowy”), pod nim commity do wypchnięcia,
    najnowszy na górze, pierwsza linia opisu.
  - **Prawa kolumna:** drzewo zmienionych plików pogrupowane po folderach, z liczbą plików przy
    każdym folderze i „N plików” w korzeniu. Foldery z jednym podfolderem sklejone w jedną
    ścieżkę (`src/ApiPlatform/Product/...`), jak w PhpStormie. Kolor nazwy według stanu: dodany,
    zmieniony, usunięty, przeniesiony (kolory motywu).
  - Zaznaczony wiersz brancha (domyślnie): pliki wszystkich commitów razem. Klik w commit:
    pliki tylko tego commitu. Klik w plik niczego nie otwiera.
  - **Dół:** pole „Wyślij tagi” z wyborem „Wszystkie” / „Z bieżącego brancha” (domyślnie
    odznaczone, niezapamiętywane; decyzja: Claude), przyciski **Push** i **Anuluj**. Enter = Push.
  - Gdy nie ma nic do wypchnięcia: napis „Nic do wypchnięcia”, Push nieaktywny (chyba że
    zaznaczone tagi).
- Push z podglądu idzie tak jak dziś (w tle, limit czasu, „Push w terminalu” przy błędzie
  uwierzytelnienia); wynik w istniejącym pasku komunikatów, potem odświeżenie listy.

## Czego nie robimy

- Bez diffu i bez otwierania plików (później, osobno).
- Bez force pusha (strzałka przy Push w PhpStormie), bez zmiany remote'a ani nazwy branchu
  docelowego w podglądzie, bez pushowania kilku repo naraz.

## Czego nie wolno zepsuć

- Zasady pushu ze specu okna gita (2026-11-24): bez `--force`, bez pytań w terminalu, limit
  czasu, „Push w terminalu”, ustawienia ssh użytkownika nietknięte.
- Komendy do odczytu bez `index.lock` (`--no-optional-locks`), jak reszta okna.
- Okno gita dostaje tylko swoje komendy: nowa komenda trafia do jego capability i do
  `build.rs`.

## Sposoby

1. **Okno dialogowe w oknie gita (wybór użytkownika).** Te same komendy i capability, wynik w
   istniejącym pasku komunikatów.
2. Osobne okno systemowe: nowa strona, capability, zapamiętywanie miejsca i łącze z oknem gita
   tylko po to, żeby dało się je przesunąć. Odrzucone.

## Jak działa

- **Rust, nowa komenda podglądu** (np. `git_push_preview(path)`): zwraca branch, remote, branch
  docelowy, czy nowy, listę commitów (hash, opis, pliki ze stanem) i pliki wszystkich razem.
  - Commity: z upstreamem `upstream..HEAD`; bez upstreamu `HEAD --not --remotes=<remote>`.
    Remote wybierany tak samo jak dziś w `push_args`.
  - Pliki commitu: `--name-status`; merge pokazuje tylko pliki, które zmienił sam merge
    (`--diff-merges=dense-combined`), a nie to, co przyszło z drugiej gałęzi.
  - Pliki wszystkich razem: to, co push zmieni na zdalnym, czyli diff od bazy
    (`merge-base` z upstreamem, a bez upstreamu od rodziców najstarszych commitów do
    wypchnięcia) do HEAD.
- **Rust, push z tagami:** `git_push` dostaje wybór tagów. Z tagami komenda zawsze ma jawny
  remote i refspec (`git push <remote> <branch> --tags` / `--follow-tags`), bo samo
  `git push --tags` wypchnęłoby tylko tagi, bez brancha. „Push w terminalu” buduje tę samą
  komendę.
- **TS:** czysta funkcja budująca drzewo plików (grupowanie, sklejanie folderów, liczby) z
  testami; dialog w `git-panel.ts` albo osobnym pliku; teksty pl/en w `locales`.

## Testy

- Rust (tymczasowe repo z gołym remote'em): commity z upstreamem i bez; merge z remote'a nie
  pokazuje cudzych plików; pusto, gdy wszystko wypchnięte; push z tagami wypycha branch i tagi.
- TS: drzewo plików (sklejanie, liczby, kolejność folderów przed plikami), dostępność przycisku.
- Ręcznie: push z paska i z menu, nowy branch, nic do wypchnięcia, tagi, Esc, błąd
  uwierzytelnienia → „Push w terminalu”.

## Zostawione budującemu

Nazwy komend i typów, dokładny wygląd dialogu w granicach zrzutu z PhpStorma, ikony plików
(wystarczą kolory stanu), sortowanie w drzewie (foldery, potem pliki, alfabetycznie).

## Decyzje po przeglądzie (decyzje: Claude)

- Push zawsze jawnie: `git push [-u] <remote> refs/heads/<branch>:refs/heads/<branch>` (pełny
  refspec z obiema stronami, więc ustawienia `push.default` / `remote.<r>.push` nie przekierują
  go na inny branch). Remote z `pushRemote` /
  `remote.pushDefault` / upstreamu (albo reguła origin), branch docelowy zawsze o tej samej
  nazwie co lokalny; `-u` tylko bez upstreamu. Podgląd pokazuje dokładnie to, co pójdzie.
  Zmienia zasadę ze specu okna gita (z upstreamem samo `git push`), bo przy upstreamie o innej
  nazwie (`git switch -c feat origin/main`) push z tagami wysłałby `feat` na zdalny `main`.
- „Nowy” znaczy: na remote nie ma jeszcze tego brancha; nowy branch bez nowych commitów też da
  się wypchnąć.
