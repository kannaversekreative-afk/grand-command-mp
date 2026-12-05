// Aorila — menu and menu search.
// The menu is a full-screen overlay. Search filters the menu items
// by their visible text; it does not submit anything anywhere.

function openMenu() {
  document.getElementById("menu").classList.add("open");
}

function closeMenu() {
  document.getElementById("menu").classList.remove("open");
}

document.addEventListener("DOMContentLoaded", function () {
  var menu = document.getElementById("menu");
  var search = document.getElementById("menu-search");

  if (search) {
    search.addEventListener("input", function () {
      var query = search.value.trim().toLowerCase();
      menu.querySelectorAll(".menu-list li").forEach(function (item) {
        item.style.display =
          query === "" || item.textContent.toLowerCase().includes(query)
            ? ""
            : "none";
      });
    });
  }

  // Close the menu when a menu link is followed.
  menu.querySelectorAll(".menu-list a").forEach(function (link) {
    link.addEventListener("click", closeMenu);
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeMenu();
  });
});
