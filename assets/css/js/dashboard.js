(async () => {
  "use strict";
  const A = window.VTAuth;
  const $ = (id) => document.getElementById(id);
  const ctx = await A.requireUser();
  if (!ctx) return;
  const { sb, user, profile } = ctx;

  $("welcome").textContent = "Bienvenue, " + ((profile && profile.first_name) || user.email);
  $("logout").addEventListener("click", A.logout);
  const pf = $("f-profile");
  $("p-email").value = user.email;
  if (profile) {
    pf.elements.first.value = profile.first_name || "";
    pf.elements.last.value = profile.last_name || "";
    pf.elements.phone.value = profile.phone || "";
    pf.elements.country.value = profile.country || "";
  }

  const STATUS = { pending: "En attente", pending_verification: "Vérification en cours", payment_received: "Paiement reçu",
    processing: "En traitement", completed: "Terminée", cancelled: "Annulée", rejected: "Rejetée", refunded: "Remboursée" };
  const SERVICE = { deposit: "Dépôt", withdrawal: "Retrait", wallet_transfer: "Portefeuille à portefeuille", international: "International" };
  const METHOD = { paypal: "PayPal", wise: "Wise", moncash: "MonCash", natcash: "NatCash" };
  const money = (n, c) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: c }).format(n);

  const count = async (statuses) => {
    let q = sb.from("transactions").select("id", { count: "exact", head: true });
    if (statuses) q = q.in("status", statuses);
    const { count: n } = await q;
    return n ?? 0;
  };
  Promise.all([count(), count(["pending", "pending_verification", "payment_received", "processing"]), count(["completed"]), count(["cancelled"])])
    .then(([t, p, d, c]) => { $("c-total").textContent = t; $("c-pending").textContent = p; $("c-done").textContent = d; $("c-cancel").textContent = c; });

  // RLS returns only this customer's rows.
  const { data: tx, error } = await sb.from("transactions")
    .select("transaction_reference,created_at,service_type,payment_method,sender_amount,sender_currency,service_fee,status")
    .order("created_at", { ascending: false }).limit(100);
  const body = $("tx-body");
  body.replaceChildren();
  const row = (cells) => { const tr = document.createElement("tr"); cells.forEach((v) => { const td = document.createElement("td"); td.textContent = v; tr.append(td); }); body.append(tr); };
  if (error) row(["Impossible de charger les transactions. Réessayez."]);
  else if (!tx.length) row(["Aucune transaction pour le moment."]);
  else tx.forEach((t) => row([t.transaction_reference, new Date(t.created_at).toLocaleDateString("fr-FR"), SERVICE[t.service_type] || t.service_type,
    METHOD[t.payment_method] || t.payment_method, money(t.sender_amount, t.sender_currency), t.sender_currency, money(t.service_fee, t.sender_currency), STATUS[t.status] || t.status]));

  const say = (f, t, ok) => { const n = f.querySelector(".note"); n.textContent = t; n.className = ok ? "note" : "error"; };
  pf.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!A.validate(pf)) return;
    const { error: er } = await sb.from("profiles").update({
      first_name: pf.elements.first.value.trim(), last_name: pf.elements.last.value.trim(),
      phone: pf.elements.phone.value.trim(), country: pf.elements.country.value.trim() || null,
    }).eq("id", user.id);
    say(pf, er ? "Enregistrement impossible. Vérifiez les champs." : "Profil enregistré.", !er);
  });
  const pw = $("f-pass");
  pw.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!A.validate(pw)) return;
    const { error: er } = await sb.auth.updateUser({ password: pw.elements.password.value });
    if (!er) pw.reset();
    say(pw, er ? A.friendly(er) : "Mot de passe mis à jour.", !er);
  });
})();
