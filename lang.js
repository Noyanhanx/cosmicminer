// EN / TR / DE yazı değişimi. Seçim tarayıcıda saklanır; ilk girişte tarayıcı dili Türkçe ya da Almancaysa o dil.
(function () {
  var KEY = "cm_lang";
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  var nav = (navigator.language || "").toLowerCase().slice(0, 2);
  var lang = saved || (nav === "tr" || nav === "de" ? nav : "en");

  function apply(l) {
    document.documentElement.lang = l;
    document.querySelectorAll("[data-en]").forEach(function (el) {
      var t = el.getAttribute("data-" + l);
      if (t !== null) el.innerHTML = t;
    });
    document.querySelectorAll("[data-set-lang]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-set-lang") === l ? "true" : "false");
    });
  }

  document.querySelectorAll("[data-set-lang]").forEach(function (b) {
    b.addEventListener("click", function () {
      lang = b.getAttribute("data-set-lang");
      try { localStorage.setItem(KEY, lang); } catch (e) {}
      apply(lang);
    });
  });
  apply(lang);
})();
