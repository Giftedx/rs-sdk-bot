# Retained Ghost return

The skull cellar uses level 0 with underground z coordinates. Surface walking cannot replace its door and ladder exit. The route opens the skull-room door at3111,9559, approaches ladder2148 at3103,9576, observes the surface landing, then uses the shared tower-door exit.

Source -> consumer -> adaptation -> check: [PR81](https://github.com/Giftedx/rs-sdk-bot/pull/81), head2bdd11d72bdcb369e35e6fe12f9c7c4ed6f1cb5d -> `packages/workers/src/quest/helpers.ts` (`leaveGhostBasement`) and `quest-priest.ts` -> retain the explicit exit and add started-journal/held553/worn552 completion; `quest-sweep.ts` hands this retained entry to the quest before bank/start travel -> focused exit/asset regressions and the declared real CLI native case.

The retained path requires one held skull553, worn ghostspeak amulet552 and a started journal. A banked skull is withdrawn through the existing observed bank debit/credit path before handoff. It completes the coffin return without repeating skull acquisition. Ordinary full-quest entry keeps its acquisition path. The saved consumer requires varp107=5, one added quest point, 28125 Prayer XP, skull consumption, retained equipment/supplies and confirmed logout.

The native entries use HP26, Magic1 and no law rune: a held skull at3113,9555,0 and a banked skull at3094,3491,0. These cover the failed cellar entry and the bank entry produced by Rune staging/cleanup. The proof retains the existing Gnome-entry Sheep Shearer and missing-input cases. Exact installed-source native qualification and live completion remain required; the upstream proof does not qualify another runtime.
