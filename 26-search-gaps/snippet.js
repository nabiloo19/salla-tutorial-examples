(function () {
  // Search Gaps, the browser side: an App Snippet. It listens to the store's search events and, when
  // a search finds nothing, fires a custom "Search Gap Seen" event that analytics tools can report on.
  // The counting itself happens in the App Function (Cloud Mode), not here.
  var S = window.Salla || window.salla;
  S.onReady(function () {
    // Device Mode: a tracker receives every e-commerce event in the customer's browser.
    S.analytics.registerTracker({
      name: "SearchGapsTracker",
      track: function (eventName, payload) {
        if (eventName !== "Products Searched") return;
        var products = payload && payload.products;
        if (!Array.isArray(products) || products.length > 0) return;
        // A custom event: every analytics tool connected to the store can now count empty searches by name.
        S.analytics.track("Search Gap Seen", {
          query: String(payload.query || "").slice(0, 100),
          page: location.pathname,
        });
      },
      page: function () {},
    });
  });
})();
