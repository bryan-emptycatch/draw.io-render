# draw.io tools

Tools for working with [draw.io](https://www.drawio.com) diagrams.

| Package | What it does |
| ------- | ------------ |
| [`@emptycatch/drawio-css`](packages/drawio-css#readme) | Style `.drawio` files with CSS (and remove that styling again), and render pages as SVG. CLI and library. |
| [`@emptycatch/drawio-slidev`](packages/drawio-slidev#readme) | [Slidev](https://sli.dev) addon: `<Drawio src="/diagram.drawio#Page" />` shows a diagram page on a slide. |

## Development

This is an npm workspace. Node.js 22 or later.

```sh
npm install
npm test          # builds drawio-css, then runs every package's tests
npm run typecheck
```

drawio-slidev uses drawio-css's built output, so the root scripts build drawio-css first.

## Releasing

Each package is released on its own by pushing a tag named `<package>@<version>`:

```sh
npm version minor -w packages/drawio-slidev   # bumps package.json only; workspaces get no tag
git commit -am "Release drawio-slidev 0.2.0"
git tag drawio-slidev@0.2.0
git push --follow-tags
```

The Release workflow checks the tag against `package.json` and publishes that package to npm. When
drawio-slidev needs a new drawio-css, release drawio-css first.

## License

[MIT](LICENSE)
