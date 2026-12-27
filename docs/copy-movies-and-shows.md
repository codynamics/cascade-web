# Movies-and-shows wording (CAS-2344)

`T(key)` in `app_template.html` (`WORDING` table) returns the flag-off text when `SHOWS_ENABLED` is false and the
flag-on text when it is true. Only these keys use it; all other wording is a plain edit.

| Key | Flag off (today) | Flag on |
|---|---|---|
| `tagline` (splash, `#splashTag`) | Your movie search engine | Your movie and TV watching engine |
| `welcome_lead` (onboarding welcome) | Cascade brings cinema, rentals and your streaming services together, and scores every film on your taste. | Cascade brings cinema, rentals and your streaming services together, and scores every movie and show on your taste. |
| `who_partner` (onboarding "Who watches" row) | My partner | I watch with a partner |
| `who_kids` (onboarding "Who watches" row) | Young kids | I watch with young kids |
| `find_hint` (Database search placeholder) | Title, actor, director | Search movies and shows by title, actor, director or creator |
| `about_lead` (About page, first sentence, CAS-2351) | Cascade follows movies through cinema, rental and streaming, and tells you when one reaches a place you watch. | Cascade follows movies and shows through cinema, rental and streaming, and tells you when one reaches a place you watch. |
| `taste_sub` (Taste subtitle) | What your ratings say you go for. Every Wow, Enjoyed, So-so, Disliked and Never moves it. | Built from your ratings of movies and shows |

Not keyed:

- Database result count: `findCountText` (CAS-2347) already says `10 results · 8 movies · 2 shows`.
- Sign-up offer line: no line naming what members get exists in the app today, so there is nothing to key.
- Splash descriptive line ("Cinema, rentals and your streaming services, in one place.") names neither movies nor films, so it is unchanged.
