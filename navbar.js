/* ====================================================================== *
 *  PHOTOMATON COQUE — navbar fixe qui se pose sur fond blanc au scroll
 *
 *  En haut de page la navbar est transparente et se pose sur le creme du
 *  hero, comme dans le Figma. Des qu'on quitte le haut, elle prend un fond
 *  blanc : sans ca elle deviendrait illisible sur la section catalogue,
 *  qui est en navy plein.
 * ====================================================================== */
(() => {
  const nav = document.querySelector('.navbar_component');
  if (!nav) return;

  /* Le seuil n'est pas a 0 : sur mobile, le rebond elastique fait osciller
     scrollY autour de zero et la navbar clignoterait a chaque micro-mouvement. */
  const THRESHOLD = 24;

  let ticking = false;
  function update() {
    nav.classList.toggle('is-scrolled', window.scrollY > THRESHOLD);
    ticking = false;
  }

  /* Passif pour ne jamais bloquer le defilement, et coalesce sur la frame
     pour ne pas recalculer des dizaines de fois entre deux rendus. */
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }, { passive: true });

  /* Etat initial : une page rechargee au milieu, ou un lien d'ancre, doit
     trouver la navbar deja dans le bon etat, sans attendre un scroll. */
  update();
})();
