const { Issuer, generators } = require("openid-client");
const router = require("express").Router();

let oidcClient = null;

async function initOIDC() {
  try {
    const issuer = await Issuer.discover(process.env.OIDC_ISSUER);
    oidcClient = new issuer.Client({
      client_id:     process.env.OIDC_CLIENT_ID,
      client_secret: process.env.OIDC_CLIENT_SECRET,
      redirect_uris: [process.env.OIDC_REDIRECT_URI],
      response_types: ["code"],
    });
    console.log("[Auth] OIDC client initialised for:", process.env.OIDC_ISSUER);
  } catch (err) {
    console.error("[Auth] OIDC init failed:", err.message);
    console.warn("auth disabled");
  }
}

router.get("/login", (req, res) => {
  if (!oidcClient) {
  return res.status(500).send("Authentication is not available.");
}

  const nonce = generators.nonce();
  const state = generators.state();
  req.session.oidcNonce = nonce;
  req.session.oidcState = state;

  const url = oidcClient.authorizationUrl({
    scope: "openid email profile",
    nonce,
    state,
  });
  res.redirect(url);
});

// handles the redirect from the OIDC provider

router.get("/callback", async (req, res) => {
  if (!oidcClient) {
  return res.redirect("/auth/login?error=oidc_not_ready");
}

  try {
    const params    = oidcClient.callbackParams(req);
    const tokenSet  = await oidcClient.callback(
      process.env.OIDC_REDIRECT_URI,
      params,
      {
        nonce: req.session.oidcNonce,
        state: req.session.oidcState,
      }
    );

    const userinfo = await oidcClient.userinfo(tokenSet);

    req.session.user = {
      id:      userinfo.sub,
      name:    userinfo.name || userinfo.email,
      email:   userinfo.email,
      picture: userinfo.picture || null,
    };
    req.session.authenticated = true;

    // clean up OIDC temp values
    delete req.session.oidcNonce;
    delete req.session.oidcState;

    res.redirect("/");
  } catch (err) {
    console.error("[Auth] Callback error:", err.message);
    res.redirect("/auth/login?error=callback_failed");
  }
});

router.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/");
  });
});


router.get("/me", (req, res) => {
  if (req.session?.authenticated) {
    res.json({ authenticated: true, user: req.session.user });
  } else {
    res.json({ authenticated: false, user: null });
  }
});

module.exports = { router, initOIDC };