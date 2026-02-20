const express = require('express')
const path = require('path')
const {open} = require('sqlite')
const sqlite3 = require('sqlite3')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')

const app = express()
app.use(express.json())

const dbPath = path.join(__dirname, 'twitterClone.db')
let db = null

// Initialize Database
const initializeDB = async () => {
  try {
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    })
  } catch (error) {
    console.log(`DB Error: ${error.message}`)
    process.exit(1)
  }
}
initializeDB()

// JWT Middleware
const authenticateToken = (request, response, next) => {
  const authHeader = request.headers['authorization']
  let jwtToken
  if (authHeader !== undefined) {
    jwtToken = authHeader.split(' ')[1]
  }

  if (jwtToken === undefined) {
    response.status(401).send('Invalid JWT Token')
  } else {
    jwt.verify(jwtToken, 'MY_SECRET_TOKEN', (error, payload) => {
      if (error) {
        response.status(401).send('Invalid JWT Token')
      } else {
        request.username = payload.username
        request.userId = payload.userId
        next()
      }
    })
  }
}

// Utility to get userId from username
const getUserIdFromUsername = async username => {
  const userQuery = `SELECT user_id FROM user WHERE username = '${username}';`
  const user = await db.get(userQuery)
  return user.user_id
}

/* ------------------------------------------------------------------------- */
/* API 1: Register User */
/* ------------------------------------------------------------------------- */
app.post('/register/', async (request, response) => {
  const {username, password, name, gender} = request.body
  const userCheckQuery = `SELECT * FROM user WHERE username = '${username}';`
  const dbUser = await db.get(userCheckQuery)

  if (dbUser !== undefined) {
    response.status(400).send('User already exists')
  } else if (password.length < 6) {
    response.status(400).send('Password is too short')
  } else {
    const hashedPassword = await bcrypt.hash(password, 10)
    const insertUserQuery = `
      INSERT INTO user (name, username, password, gender)
      VALUES ('${name}', '${username}', '${hashedPassword}', '${gender}');
    `
    await db.run(insertUserQuery)
    response.status(200).send('User created successfully')
  }
})

/* ------------------------------------------------------------------------- */
/* API 2: Login */
/* ------------------------------------------------------------------------- */
app.post('/login/', async (request, response) => {
  const {username, password} = request.body
  const userQuery = `SELECT * FROM user WHERE username = '${username}';`
  const dbUser = await db.get(userQuery)

  if (dbUser === undefined) {
    response.status(400).send('Invalid user')
  } else {
    const isPasswordMatched = await bcrypt.compare(password, dbUser.password)
    if (isPasswordMatched) {
      const payload = {username: username, userId: dbUser.user_id}
      const jwtToken = jwt.sign(payload, 'MY_SECRET_TOKEN')
      response.send({jwtToken})
    } else {
      response.status(400).send('Invalid password')
    }
  }
})

/* ------------------------------------------------------------------------- */
/* API 3: Get User Tweet Feed (Latest 4 Tweets) */
/* ------------------------------------------------------------------------- */
app.get('/user/tweets/feed/', authenticateToken, async (request, response) => {
  const {username} = request
  const userId = await getUserIdFromUsername(username)

  const feedQuery = `
    SELECT user.username, tweet.tweet, tweet.date_time AS dateTime
    FROM follower
    INNER JOIN tweet ON follower.following_user_id = tweet.user_id
    INNER JOIN user ON tweet.user_id = user.user_id
    WHERE follower.follower_user_id = ${userId}
    ORDER BY tweet.date_time DESC
    LIMIT 4;
  `
  const tweets = await db.all(feedQuery)
  response.send(tweets)
})

/* ------------------------------------------------------------------------- */
/* API 4: Get Following List */
/* ------------------------------------------------------------------------- */
app.get('/user/following/', authenticateToken, async (request, response) => {
  const {username} = request
  const userId = await getUserIdFromUsername(username)
  const followingQuery = `
    SELECT name FROM user
    INNER JOIN follower ON user.user_id = follower.following_user_id
    WHERE follower.follower_user_id = ${userId};
  `
  const result = await db.all(followingQuery)
  response.send(result)
})

/* ------------------------------------------------------------------------- */
/* API 5: Get Followers List */
/* ------------------------------------------------------------------------- */
app.get('/user/followers/', authenticateToken, async (request, response) => {
  const {username} = request
  const userId = await getUserIdFromUsername(username)
  const followersQuery = `
    SELECT name FROM user
    INNER JOIN follower ON user.user_id = follower.follower_user_id
    WHERE follower.following_user_id = ${userId};
  `
  const result = await db.all(followersQuery)
  response.send(result)
})

/* ------------------------------------------------------------------------- */
/* API 6: Get Tweet Details */
/* ------------------------------------------------------------------------- */
app.get('/tweets/:tweetId/', authenticateToken, async (request, response) => {
  const {tweetId} = request.params
  const {username} = request
  const userId = await getUserIdFromUsername(username)

  const accessQuery = `
    SELECT * FROM tweet
    INNER JOIN follower ON tweet.user_id = follower.following_user_id
    WHERE tweet.tweet_id = ${tweetId} AND follower.follower_user_id = ${userId};
  `
  const tweetAccess = await db.get(accessQuery)

  if (tweetAccess === undefined) {
    response.status(401).send('Invalid Request')
  } else {
    const tweetDetailsQuery = `
      SELECT 
        tweet.tweet,
        COUNT(DISTINCT like.like_id) AS likes,
        COUNT(DISTINCT reply.reply_id) AS replies,
        tweet.date_time AS dateTime
      FROM tweet
      LEFT JOIN like ON tweet.tweet_id = like.tweet_id
      LEFT JOIN reply ON tweet.tweet_id = reply.tweet_id
      WHERE tweet.tweet_id = ${tweetId};
    `
    const tweetDetails = await db.get(tweetDetailsQuery)
    response.send(tweetDetails)
  }
})

/* ------------------------------------------------------------------------- */
/* API 7: Get Tweet Likes */
/* ------------------------------------------------------------------------- */
app.get(
  '/tweets/:tweetId/likes/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const {username} = request
    const userId = await getUserIdFromUsername(username)

    const accessQuery = `
    SELECT * FROM tweet
    INNER JOIN follower ON tweet.user_id = follower.following_user_id
    WHERE tweet.tweet_id = ${tweetId} AND follower.follower_user_id = ${userId};
  `
    const tweetAccess = await db.get(accessQuery)

    if (tweetAccess === undefined) {
      response.status(401).send('Invalid Request')
    } else {
      const likesQuery = `
      SELECT user.username
      FROM like INNER JOIN user ON like.user_id = user.user_id
      WHERE like.tweet_id = ${tweetId};
    `
      const likes = await db.all(likesQuery)
      response.send({likes: likes.map(l => l.username)})
    }
  },
)

/* ------------------------------------------------------------------------- */
/* API 8: Get Tweet Replies */
/* ------------------------------------------------------------------------- */
app.get(
  '/tweets/:tweetId/replies/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const {username} = request
    const userId = await getUserIdFromUsername(username)

    const accessQuery = `
    SELECT * FROM tweet
    INNER JOIN follower ON tweet.user_id = follower.following_user_id
    WHERE tweet.tweet_id = ${tweetId} AND follower.follower_user_id = ${userId};
  `
    const tweetAccess = await db.get(accessQuery)

    if (tweetAccess === undefined) {
      response.status(401).send('Invalid Request')
    } else {
      const repliesQuery = `
      SELECT user.name, reply.reply
      FROM reply
      INNER JOIN user ON reply.user_id = user.user_id
      WHERE reply.tweet_id = ${tweetId};
    `
      const replies = await db.all(repliesQuery)
      response.send({replies})
    }
  },
)

/* ------------------------------------------------------------------------- */
/* API 9: Get All Tweets of the User */
/* ------------------------------------------------------------------------- */
app.get('/user/tweets/', authenticateToken, async (request, response) => {
  const {username} = request
  const userId = await getUserIdFromUsername(username)

  const tweetsQuery = `
    SELECT 
      tweet.tweet,
      COUNT(DISTINCT like.like_id) AS likes,
      COUNT(DISTINCT reply.reply_id) AS replies,
      tweet.date_time AS dateTime
    FROM tweet
    LEFT JOIN like ON tweet.tweet_id = like.tweet_id
    LEFT JOIN reply ON tweet.tweet_id = reply.tweet_id
    WHERE tweet.user_id = ${userId}
    GROUP BY tweet.tweet_id;
  `
  const tweets = await db.all(tweetsQuery)
  response.send(tweets)
})

/* ------------------------------------------------------------------------- */
/* API 10: Create Tweet */
/* ------------------------------------------------------------------------- */
app.post('/user/tweets/', authenticateToken, async (request, response) => {
  const {tweet} = request.body
  const {username} = request
  const userId = await getUserIdFromUsername(username)
  const createQuery = `
    INSERT INTO tweet (tweet, user_id, date_time)
    VALUES ('${tweet}', ${userId}, datetime('now'));
  `
  await db.run(createQuery)
  response.send('Created a Tweet')
})

/* ------------------------------------------------------------------------- */
/* API 11: Delete Tweet */
/* ------------------------------------------------------------------------- */
app.delete(
  '/tweets/:tweetId/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const {username} = request
    const userId = await getUserIdFromUsername(username)

    const userTweetQuery = `
    SELECT * FROM tweet WHERE tweet_id = ${tweetId} AND user_id = ${userId};
  `
    const tweet = await db.get(userTweetQuery)
    if (tweet === undefined) {
      response.status(401).send('Invalid Request')
    } else {
      const deleteQuery = `DELETE FROM tweet WHERE tweet_id = ${tweetId};`
      await db.run(deleteQuery)
      response.send('Tweet Removed')
    }
  },
)

/* ------------------------------------------------------------------------- */
module.exports = app
