/* ====================================================================== *
 *  PHOTOMATON COQUE — jauge de progression des etapes, mobile portrait
 *
 *  Le rail vertical se remplit au fur et a mesure qu'on parcourt la section
 *  "Comment ca marche". Il atteint 100 % quand le bas de la section touche
 *  le bas de l'ecran, donc pile au moment ou on a tout vu.
 * ====================================================================== */
(() => {
  const section = document.querySelector('.section_steps');
  const rail    = document.querySelector('.tracker');
  const fill    = document.querySelector('.tracker-avance');
  if (!section || !rail || !fill) return;

  /* Le rail n'est stylé qu'au breakpoint tiny de Webflow. Au-dessus il n'a
     ni largeur ni hauteur : inutile de calculer quoi que ce soit. */
  const mobile = window.matchMedia('(max-width: 479px)');

  const clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;

  let ticking = false;

  function measure() {
    const rect = section.getBoundingClientRect();
    const vh   = window.innerHeight;

    /* 0 quand le haut de la section atteint le haut de l'ecran,
       1 quand son bas atteint le bas de l'ecran. Le garde-fou a 1 evite la
       division par zero si la section devenait plus courte que l'ecran. */
    const span = Math.max(rect.height - vh, 1);
    const p    = clamp(-rect.top / span);

    /* On anime scaleY plutot que height : le compositeur s'en charge, sans
       recalcul de mise en page a chaque frame. Une barre qui declenche un
       reflow par frame saccade sur mobile.
       Le plancher reproduit le min-height de 20px pose dans le Designer,
       pour que le rail ne soit jamais completement vide. */
    const railH = rail.clientHeight;
    const floor = railH > 0 ? Math.min(20 / railH, 1) : 0;
    fill.style.transform = 'scaleY(' + (floor + (1 - floor) * p).toFixed(4) + ')';
  }

  function update() {
    ticking = false;
    if (!mobile.matches) {
      fill.style.transform = '';   // on rend la main au CSS hors mobile
      return;
    }
    measure();
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }

  /* Passif : la jauge ne doit jamais retarder le defilement. */
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  window.addEventListener('orientationchange', onScroll, { passive: true });
  mobile.addEventListener('change', update);

  /* Etat initial : une page rechargee au milieu de la section doit afficher
     la bonne avance sans attendre un premier scroll. */
  update();
})();
