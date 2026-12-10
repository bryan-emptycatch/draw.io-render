// Slidev merges this into the deck's Vite config. drawio-css depends on
// CommonJS packages (@xmldom/xmldom, postcss), which the dev server only
// serves to the browser after pre-bundling them. The "a > b" form finds
// drawio-css through this addon, so it also works when it isn't hoisted.
export default {
  optimizeDeps: {
    include: ['@emptycatch/drawio-slidev > @emptycatch/drawio-css'],
  },
};
