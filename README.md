# photomaton-coque-3d

Assets statiques de la section 3D « Tes plus beaux moments » du site PHOTOMATON COQUE (Webflow).

Servis gratuitement par jsDelivr depuis ce dépôt public.

## Fichiers

| Fichier | Rôle |
|---|---|
| `tracker.js` | Jauge de progression des etapes, mobile portrait (script classique). |
| `navbar.js` | Navbar fixe, fond blanc au scroll (script classique). |
| `faq.js` | Accordeon de la FAQ (script classique). |
| `catalogue.js` | Recherche et filtre par marque du catalogue de modeles (script classique, pas un module). |
| `scene.js` | Module ES Three.js : scène, coque, rouleau de texte. Lit les moments dans le DOM (Collection List Webflow). |
| `iphone-17-pro-fast-normal.glb` | Modèle iPhone 17 Pro. |
| `coque-3d-desktop-1440.mp4` | Rendu de repli desktop. |
| `coque-3d-mobile-375.mp4` | Rendu de repli mobile. |

## Utilisation

Le module a besoin d'un import map dans le `<head>` de la page, car les addons Three.js importent le spécificateur nu `three` :

```html
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"
  }
}
</script>
```

Puis, dans la section :

```html
<script type="module" src="https://cdn.jsdelivr.net/gh/davidvoge/photomaton-coque-3d@v7/scene.js"></script>
<script defer src="https://cdn.jsdelivr.net/gh/davidvoge/photomaton-coque-3d@v7/catalogue.js"></script>
```

Le `.glb` est résolu relativement à `scene.js` via `import.meta.url`, il n'y a donc rien d'autre à câbler.

## Déployer une nouvelle version

jsDelivr met en cache de façon agressive. On publie par tag, jamais sur `@main` :

```bash
git add -A && git commit -m "..."
git tag v4 && git push origin main --tags
```

Puis remplacer le tag dans les Embed Webflow.
