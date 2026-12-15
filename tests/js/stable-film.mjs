// CAS-2182: a film whose status never depends on the day. Tests that need "a film an agent owns" used to take
// E.MOVIES[0] / the first unwatched catalogue film, whose cinema window can open or close on today's date — so
// the same test passed in UTC and failed in Sydney before 11am (the UTC date was still yesterday) or on the
// day a catalogue film flipped. `_fixture` exempts it from rederiveStatuses(), so `status` is read back as set
// and a stream agent lists it at any hour on any date. One per id, pushed into E.MOVIES once and left there.
export function stableFilm(E, tmdbId){
  const existing = E.MOVIES.find(m => m.tmdb_id === tmdbId);
  if(existing) return existing;
  const film = {
    tmdb_id: tmdbId, title: `CAS-2182 stable fixture ${-tmdbId}`, _fixture: true,
    status: ["included_streaming"], genres: [], age_rating: null, language: "xx",
    availability_confidence: "confirmed",
    offers: [{ service: "Test", type: "sub", price: null, format: null }],
    wm_user_rating: 90, wm_critic_score: 90,
  };
  E.MOVIES.push(film);
  E.invalidateComputeCaches();
  return film;
}
