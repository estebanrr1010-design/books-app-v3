# Shelf v3 (books-app-v3)

A personal 3D virtual bookshelf and reading room, refined to Apple's Human Interface Guidelines.

This is a standalone fork of `books-app-v2`, with its own repository, GitHub Pages deployment,
IndexedDB database (`BooksAppV3DB`), `localStorage` namespace (`books_v3_*`), service-worker cache
(`books-app-v3-shell-*`), PWA manifest id and Capacitor bundle id (`com.esteban.booksapp.v3`).
Nothing is shared with v2.

- Live: https://estebanrr1010-design.github.io/books-app-v3/
- Repo: https://github.com/estebanrr1010-design/books-app-v3

## Development

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check + production build to dist/
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy-pages.yml`.
