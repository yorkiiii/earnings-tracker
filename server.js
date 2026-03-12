const express = require('express');
const cors = require('cors');
const axios = require('axios');
const cron = require('node-cron');
const webpush = require('web-push');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

// ============================================
// CONFIGURATION
// ============================================

// You'll need to sign up for a free API key at one of these:
// - https://financialmodelingprep.com (free tier available)
// - https://www.alphavantage.co (free tier available)

const FINANCIAL_API_KEY = process.env.FINANCIAL_API_KEY || 'demo'; // Replace with your key
const FINANCIAL_API = 'https://financialmodelingprep.com/api/v4';

// For push notifications (you'll generate these)
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
        'mailto:your-email@example.com',
        VAPID_PUBLIC_KEY,
        VAPID_PRIVATE_KEY
    );
}

// In-memory storage (use a database like MongoDB for production)
const subscriptions = [];
const userStocks = {};

// ============================================
// ENDPOINTS
// ============================================

// Get earnings date for a stock
app.get('/api/earnings', async (req, res) => {
    try {
        const { ticker } = req.query;
        
        if (!ticker) {
            return res.status(400).json({ error: 'Ticker required' });
        }

        // Using Financial Modeling Prep API
        const response = await axios.get(
            `${FINANCIAL_API}/earning_calendar?apikey=${FINANCIAL_API_KEY}`
        );

        const data = response.data;
        const stock = data.find(s => s.symbol === ticker.toUpperCase());

        if (!stock || !stock.date) {
            return res.status(404).json({ 
                error: `No upcoming earnings found for ${ticker}. Try another ticker or check the spelling.` 
            });
        }

        res.json({
            ticker: stock.symbol,
            earningsDate: stock.date,
            time: stock.time || 'Not specified'
        });

    } catch (error) {
        console.error('Error fetching earnings:', error.message);
        
        if (FINANCIAL_API_KEY === 'demo') {
            return res.status(500).json({ 
                error: 'API key not configured. See setup guide.' 
            });
        }

        res.status(500).json({ 
            error: 'Could not fetch earnings data. Try again later.' 
        });
    }
});

// Subscribe to push notifications
app.post('/api/subscribe', (req, res) => {
    const subscription = req.body;
    
    if (!subscription || !subscription.endpoint) {
        return res.status(400).json({ error: 'Invalid subscription' });
    }

    // Store subscription (in production, save to database)
    subscriptions.push(subscription);
    
    res.status(201).json({ message: 'Subscribed successfully' });
});

// Store user's stocks (for notification checking)
app.post('/api/user-stocks', (req, res) => {
    const { userId, stocks } = req.body;
    
    if (!userId || !stocks) {
        return res.status(400).json({ error: 'Missing userId or stocks' });
    }

    userStocks[userId] = stocks;
    res.json({ message: 'Stocks saved' });
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ============================================
// SCHEDULED TASKS
// ============================================

// Check earnings daily at 9 AM (UTC)
cron.schedule('0 9 * * *', async () => {
    console.log('Running daily earnings check...');
    
    try {
        // Fetch all upcoming earnings
        const response = await axios.get(
            `${FINANCIAL_API}/earning_calendar?apikey=${FINANCIAL_API_KEY}`
        );

        const earningsData = response.data;
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const tomorrowStr = tomorrow.toISOString().split('T')[0];

        // Check each user's stocks
        for (const [userId, userStockList] of Object.entries(userStocks)) {
            const earningsTomorrow = userStockList.filter(stock => {
                const earning = earningsData.find(e => e.symbol === stock.ticker);
                return earning && earning.date === tomorrowStr;
            });

            if (earningsTomorrow.length > 0 && subscriptions.length > 0) {
                // Send notifications
                const message = `📈 ${earningsTomorrow.map(s => s.ticker).join(', ')} reports earnings tomorrow!`;
                
                subscriptions.forEach(subscription => {
                    sendNotification(subscription, {
                        title: 'Earnings Tomorrow! 📊',
                        body: message,
                        icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect fill="%23ec4899" width="192" height="192"/><text x="96" y="110" font-size="120" fill="white" text-anchor="middle">📈</text></svg>'
                    });
                });
            }
        }
    } catch (error) {
        console.error('Error in earnings check:', error.message);
    }
});

async function sendNotification(subscription, payload) {
    try {
        await webpush.sendNotification(
            subscription,
            JSON.stringify(payload)
        );
    } catch (error) {
        if (error.statusCode === 410) {
            // Subscription expired, remove it
            subscriptions.splice(subscriptions.indexOf(subscription), 1);
        }
    }
}

// ============================================
// START SERVER
// ============================================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`✅ Earnings Tracker Backend running on port ${PORT}`);
    console.log(`📍 Health check: http://localhost:${PORT}/api/health`);
    
    if (FINANCIAL_API_KEY === 'demo') {
        console.log('⚠️  WARNING: Using demo API key. Set FINANCIAL_API_KEY for real data.');
    }
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('Shutting down gracefully...');
    process.exit(0);
});