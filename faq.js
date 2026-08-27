/* ====================================================================== *
 *  PHOTOMATON COQUE — accordeon FAQ
 *
 *  L'ouverture anime grid-template-rows de 0fr a 1fr plutot qu'une hauteur
 *  en pixels. Trois raisons : aucune mesure JS, donc rien a recalculer au
 *  redimensionnement ou quand la police finit de charger ; la transition
 *  reste fluide meme si le texte reflow ; et le contenu n'est jamais
 *  tronque par un max-height sous-estime.
 * ====================================================================== */
(() => {
  const list = document.querySelector('.faq_list');
  if (!list) return;

  const items = [...list.querySelectorAll('.faq_item')].map((el, i) => {
    const q = el.querySelector('.faq_question');
    const a = el.querySelector('.faq_answer');
    if (!q || !a) return null;

    /* Le balisage de depart est en div. On lui donne sa semantique ici
       plutot que dans le Designer, ou ces attributs se perdraient. */
    const qid = 'faq-q-' + i;
    const aid = 'faq-a-' + i;
    q.setAttribute('role', 'button');
    q.setAttribute('tabindex', '0');
    q.setAttribute('aria-expanded', 'false');
    q.setAttribute('aria-controls', aid);
    q.id = qid;
    a.id = aid;
    a.setAttribute('role', 'region');
    a.setAttribute('aria-labelledby', qid);

    return { el, q, a, open: false };
  }).filter(Boolean);

  if (!items.length) return;

  function setOpen(item, open) {
    if (item.open === open) return;
    item.open = open;
    item.a.classList.toggle('is-open', open);
    item.el.classList.toggle('is-open', open);
    item.q.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* Un seul volet ouvert : la liste reste courte et scannable, et fermer
     l'ancien pendant qu'on ouvre le nouveau donne un mouvement unique. */
  function toggle(item) {
    const willOpen = !item.open;
    for (const other of items) if (other !== item) setOpen(other, false);
    setOpen(item, willOpen);

    /* Si le volet ouvert deborde sous le pli, on le ramene. "nearest" ne
       bouge la page que si c'est necessaire, donc pas de saut gratuit. */
    if (willOpen) {
      setTimeout(() => {
        const r = item.el.getBoundingClientRect();
        if (r.bottom > window.innerHeight || r.top < 0) {
          item.el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 400);
    }
  }

  items.forEach((item, i) => {
    item.q.addEventListener('click', () => toggle(item));
    item.q.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(item); return; }
      /* Fleches pour circuler entre les questions, comme dans un vrai
         accordeon : le clavier ne doit pas passer par tout le contenu. */
      let next = null;
      if (e.key === 'ArrowDown') next = items[(i + 1) % items.length];
      if (e.key === 'ArrowUp')   next = items[(i - 1 + items.length) % items.length];
      if (e.key === 'Home')      next = items[0];
      if (e.key === 'End')       next = items[items.length - 1];
      if (next) { e.preventDefault(); next.q.focus(); }
    });
  });

  /* Premiere question ouverte au chargement, comme dans la maquette, mais
     sans animation : on ne montre pas un mouvement que personne n'a demande. */
  list.classList.add('is-ready');
  setOpen(items[0], true);
  requestAnimationFrame(() => requestAnimationFrame(() => list.classList.add('is-animated')));
})();
