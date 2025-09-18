/* eslint-disable no-undef */
/* eslint-disable no-unused-vars */
require("dotenv").config();

const functions = require("firebase-functions");
const admin = require("firebase-admin");
admin.initializeApp();

// Database reference
const dbRef = admin.firestore().doc("tokens/demo");

// Twitter API init
const { TwitterApi } = require("twitter-api-v2");
const twitterClient = new TwitterApi({
  clientId: process.env.TWITTER_CLIENT_ID,
  clientSecret: process.env.TWITTER_CLIENT_SECRET,
});

const callbackURL = process.env.TWITTER_CALLBACK_URL;

// OpenAI API init
const OpenAI = require("openai");
const openai = new OpenAI({
  organization: process.env.OPENAI_ORG,
  apiKey: process.env.OPENAI_API_KEY,
});
// const openai = new OpenAIApi(configuration);

// STEP 1 - Auth URL
exports.auth = functions.https.onRequest((req, res) => {
  (async () => {
    try {
      const { url, codeVerifier, state } = twitterClient.generateOAuth2AuthLink(
        callbackURL,
        { scope: ["tweet.read", "tweet.write", "users.read", "offline.access"] }
      );

      await dbRef.set({ codeVerifier, state });

      res.redirect(url);
    } catch (err) {
      console.error(err);
      res.status(500).send("Internal Server Error");
    }
  })(); // <-- مهم جداً: تنفذ الفوراً
});

// STEP 2 - Verify callback code, store access_token
exports.callback = functions.https.onRequest(async (request, response) => {
  const { state, code } = request.query;

  const dbSnapshot = await dbRef.get();
  const { codeVerifier, state: storedState } = dbSnapshot.data();

  if (state !== storedState) {
    return response.status(400).send("Stored tokens do not match!");
  }

  const {
    client: loggedClient,
    accessToken,
    refreshToken,
  } = await twitterClient.loginWithOAuth2({
    code,
    codeVerifier,
    redirectUri: callbackURL,
  });

  await dbRef.set({ accessToken, refreshToken });
  // response.sendStatus(200);

  const { data } = await loggedClient.v2.me(); // start using the client if you want

  response.send(data);
});

// STEP 3 - Refresh tokens and post tweets
exports.tweet = functions.https.onRequest(async (request, response) => {
  const { refreshToken } = (await dbRef.get()).data();

  const {
    client: refreshedClient,
    accessToken,
    refreshToken: newRefreshToken,
  } = await twitterClient.refreshOAuth2Token(refreshToken);

  await dbRef.set({ accessToken, refreshToken: newRefreshToken });

  const completion = await openai.chat.completions.create({
    model: "gpt-3.5-turbo",
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "tweet something cool for #techtwitter" },
    ],
    max_tokens: 64,
  });

  const tweetText = completion.choices[0].message.content;

  const { data } = await refreshedClient.v2.tweet(tweetText);
  response.send(data);
});
