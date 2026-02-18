import { h, render } from "https://esm.sh/preact@10.26.4";
import { useEffect, useState } from "https://esm.sh/preact@10.26.4/hooks";
import { API_BASE } from "./config.js";
import { getSession } from "./session.js";

function HomePage() {
  const [cars, setCars] = useState([]);
  const [error, setError] = useState("");
  const session = getSession();

  useEffect(() => {
    fetch(`${API_BASE}/cars`)
      .then((res) => res.json())
      .then((data) => setCars(data.cars || []))
      .catch(() => setError("Could not load cars. Is backend running?"));
  }, []);

  return h("div", { class: "page-wrap" }, [
    h("header", { class: "home-header" }, [
      h("h1", null, "Car Auction POC"),
      h("p", null, `Signed in as ${session.displayName} (${session.userId})`)
    ]),
    error ? h("p", { class: "error-text" }, error) : null,
    h(
      "section",
      { class: "car-grid" },
      cars.map((car) =>
        h("article", { class: "car-card", key: car.id }, [
          h("img", {
            src: car.image_url,
            alt: car.title,
            loading: "lazy"
          }),
          h("div", { class: "car-card-body" }, [
            h("h2", null, car.title),
            h("p", null, `${car.year} • ${car.fuel} • ${car.transmission}`),
            h("p", null, `Start: ₹ ${Number(car.starting_price || 0).toLocaleString("en-IN")}`),
            h(
              "a",
              { href: `./car.html?carId=${encodeURIComponent(car.id)}`, class: "btn-link" },
              "Open Auction"
            )
          ])
        ])
      )
    )
  ]);
}

render(h(HomePage), document.getElementById("app"));
