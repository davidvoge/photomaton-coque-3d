/* ====================================================================== *
 *  PHOTOMATON COQUE — recherche et filtre du catalogue de modeles
 *
 *  Tout le catalogue est deja dans le DOM (Collection List Webflow non
 *  filtree), donc le filtrage est purement client : aucun aller-retour
 *  serveur, aucun rechargement, la frappe est instantanee.
 *
 *  Pourquoi pas Finsweet Attributes : son API repose entierement sur des
 *  attributs fs-cmsfilter-* poses sur des div, et l'API headless Webflow
 *  refuse d'ecrire un attribut personnalise sur un element Block. On cible
 *  donc les classes Client First, qui sont deja la.
 * ====================================================================== */
(() => {
  const root = document.querySelector('.section_catalog');
  if (!root) return;

  /* Insensible a la casse ET aux accents : en francais, taper "modele"
     doit trouver "modèle", et "Rêno" doit trouver "Reno". */
  const norm = s => (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();

  const input    = root.querySelector('.catalog_input');
  const clearBtn = root.querySelector('.catalog_clear');
  const empty    = root.querySelector('.catalog_empty');
  const emptyBtn = root.querySelector('.catalog_empty-reset');
  const bands    = [...root.querySelectorAll('.catalog_band')];
  const popBand  = bands[0] || null;   // "Les plus imprimes"
  const allBand  = bands[1] || null;   // le pool complet
  const allCard  = root.querySelector('.catalog_card.is-all');
  const eyebrow  = allBand && allBand.querySelector('.catalog_eyebrow');
  const eyebrowIdle = eyebrow ? eyebrow.textContent.trim() : 'Toutes les marques';

  if (!allBand) return;

  /* Le compteur de resultats est annonce aux lecteurs d'ecran. */
  if (eyebrow) eyebrow.setAttribute('aria-live', 'polite');

  /* ---- le pool ------------------------------------------------------- */
  const pool = [...allBand.querySelectorAll('.catalog_card')]
    .filter(el => !el.classList.contains('is-all'))
    .map(el => ({
      el,
      name : norm(el.querySelector('.catalog_model')?.textContent),
      brand: norm(el.querySelector('.catalog_brand')?.textContent),
    }));

  /* ---- les puces ----------------------------------------------------- */
  const chips = [...root.querySelectorAll('.catalog_chip')].map(el => {
    const label = el.querySelector('.catalog_chip-label');
    return {
      el,
      brand: label ? norm(label.textContent) : '',   // pas de label = puce "Tous"
      count: el.querySelector('.catalog_chip-count'),
    };
  });

  let query = '';
  let brand = '';
  /* Au repos, la liste complete est repliee sur une seule rangee desktop :
     4 modeles plus la carte "+N modeles" qui occupe la 5e colonne. */
  const COLLAPSED = 4;
  let expanded = false;

  const hitsQuery = m => !query || (m.name + ' ' + m.brand).includes(query);
  const hitsBrand = m => !brand || m.brand === brand;

  function render() {
    const filtering = Boolean(query || brand);
    /* Replie seulement au repos : des qu'on cherche, on montre tout ce qui
       correspond, sinon on cacherait des resultats demandes explicitement. */
    const collapsed = !filtering && !expanded;
    let matched = 0;   // ce qui correspond au filtre
    let shown   = 0;   // ce qui est reellement affiche

    for (const m of pool) {
      const ok = hitsQuery(m) && hitsBrand(m);
      if (ok) matched++;
      const visible = ok && (!collapsed || matched <= COLLAPSED);
      m.el.hidden = !visible;
      if (visible) shown++;
    }

    /* Les compteurs de puces suivent la recherche en cours : ils disent
       combien de resultats chaque marque apporterait, pas un total fige. */
    for (const c of chips) {
      const n = pool.filter(m => hitsQuery(m) && (!c.brand || m.brand === c.brand)).length;
      if (c.count) c.count.textContent = String(n);
      c.el.classList.toggle('is-active', c.brand === brand);
      /* Une marque sans resultat reste visible mais eteinte : la rangee de
         puces ne doit pas se reorganiser sous les doigts pendant la frappe. */
      c.el.classList.toggle('is-empty', n === 0 && c.brand !== brand);
    }

    /* "Les plus imprimes" est un raccourci de decouverte. Des qu'on cherche,
       le raccourci n'a plus de sens et laisse la place aux resultats. */
    if (popBand) popBand.hidden = filtering;

    if (eyebrow) {
      eyebrow.textContent = filtering
        ? (matched === 0 ? 'Aucun resultat'
                         : matched + (matched > 1 ? ' modeles trouves' : ' modele trouve'))
        : eyebrowIdle;
    }

    /* La carte "+N modeles" est un "voir plus", pas un reset.
       Elle n'apparait donc jamais pendant une recherche : proposer d'afficher
       ce que l'utilisateur vient d'exclure irait contre son intention. */
    if (allCard) {
      const rest = collapsed ? matched - shown : 0;
      allCard.hidden = rest <= 0;
      const n = allCard.querySelector('.catalog_all-count');
      const l = allCard.querySelector('.catalog_all-link');
      if (n) n.textContent = '+' + rest + (rest > 1 ? ' modeles' : ' modele');
      if (l) l.textContent = 'Voir la liste complete';
    }

    if (empty) empty.classList.toggle('is-visible', matched === 0);
    allBand.hidden = matched === 0;
    if (clearBtn) clearBtn.classList.toggle('is-visible', query !== '');
  }

  /* ---- interactions -------------------------------------------------- */
  let timer;
  const onType = () => {
    clearTimeout(timer);
    /* 120 ms : assez court pour rester instantane a la frappe, assez long
       pour ne pas recalculer a chaque touche sur un gros catalogue. */
    timer = setTimeout(() => { query = norm(input.value); render(); }, 120);
  };

  function resetAll(focus) {
    query = ''; brand = '';
    if (input) input.value = '';
    render();
    if (focus && input) input.focus();
  }

  if (input) {
    input.addEventListener('input', onType);
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); input.value = ''; query = ''; render(); }
      if (e.key === 'Enter')  e.preventDefault();   // pas de soumission
    });
  }

  if (clearBtn) {
    const doClear = () => { if (input) input.value = ''; query = ''; render(); if (input) input.focus(); };
    clearBtn.addEventListener('click', doClear);
    clearBtn.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doClear(); }
    });
  }

  for (const c of chips) {
    c.el.addEventListener('click', e => {
      e.preventDefault();
      /* Recliquer la marque active la desactive : la puce est un interrupteur,
         pas un cul-de-sac qui obligerait a viser "Tous les modeles". */
      brand = (brand === c.brand) ? '' : c.brand;
      render();
    });
  }

  if (emptyBtn) emptyBtn.addEventListener('click', () => resetAll(true));
    /* Deplier est un aller simple pour la session : re-replier tout seul apres
     une recherche effacee serait vecu comme une perte de contexte. */
  if (allCard) allCard.addEventListener('click', e => { e.preventDefault(); expanded = true; render(); });

  render();
})();
