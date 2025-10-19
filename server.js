const express = require('express');
const cors = require('cors');
const { AccessToken } = require('livekit-server-sdk');
const path = require('path');
const twilio = require('twilio');
require('dotenv').config();

const app = express();
const port = 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

// LiveKit Configuration
const apiKey = process.env.LIVEKIT_API_KEY;
const apiSecret = process.env.LIVEKIT_API_SECRET;
const liveKitUrl = process.env.LIVEKIT_URL;

// Twilio Configuration
const twilioAccountSid = process.env.TWILIO_ACCOUNT_SID;
const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;

const twilioClient = twilioAccountSid && twilioAuthToken ? 
    twilio(twilioAccountSid, twilioAuthToken) : null;

// Store active calls
const activeCalls = new Map();

// Serve index.html
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Test endpoint to verify LiveKit connection
app.get('/test-livekit', async (req, res) => {
    try {
        res.json({
            livekitUrl: liveKitUrl,
            message: 'LiveKit configuration check',
            apiKey: apiKey ? 'CONFIGURED' : 'MISSING'
        });
    } catch (error) {
        res.json({
            error: error.message,
            message: 'Error checking LiveKit'
        });
    }
});

// GET endpoint for testing call-handler in browser
app.get('/call-handler', (req, res) => {
    const roomName = req.query.roomName || 'test-room';
    const participantIdentity = `phone-${Date.now()}`;
    
    console.log(`🔧 TEST: GET request to call-handler for room: ${roomName}`);
    
    const twiml = `
        <Response>
            <Say voice="alice">Hello! This is a test response from call-handler.</Say>
            <Say>Room: ${roomName}</Say>
            <Say>Participant: ${participantIdentity}</Say>
            <Connect>
                <Room username="${participantIdentity}">${roomName}</Room>
            </Connect>
        </Response>
    `;
    
    res.set('Content-Type', 'text/xml');
    res.send(twiml);
});

// POST endpoint for Twilio webhook (actual call handler)
// UPDATED call-handler using SIP Dial instead of Room verb
// UPDATED call-handler for inbound SIP trunk
app.post('/call-handler', (req, res) => {
    const { To, From } = req.body;
    const roomName = req.query.roomName || 'test-room';
    const participantIdentity = `phone-${From || Date.now()}`;
    
    console.log(`📞 OUTBOUND CALL: To ${To} from ${From}`);
    console.log(`🎯 Connecting to LiveKit room: ${roomName}`);
    console.log(`👤 Phone participant: ${participantIdentity}`);
    
    try {
        // Use your LiveKit project domain for inbound SIP
        const liveKitSipDomain = 'web-to-phone-elkz9r7v.livekit.cloud';
        
        // For inbound trunk, the SIP URI format is: sip:roomName@your-domain
        const sipUri = `sip:${roomName}@${liveKitSipDomain}`;
        
        console.log(`🔗 INBOUND SIP URI: ${sipUri}`);
        console.log(`📞 Dialing into LiveKit via INBOUND trunk`);
        
        const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Dial>
        <Sip>${sipUri}</Sip>
    </Dial>
</Response>`;
        
        console.log(`✅ TwiML with INBOUND SIP Dial generated`);
        
        res.set('Content-Type', 'text/xml');
        res.send(twiml);
        
    } catch (error) {
        console.error('❌ Error in call-handler:', error);
        
        // Fallback to Room verb
        try {
            console.log('🔄 Falling back to Room verb...');
            const token = new AccessToken(apiKey, apiSecret, {
                identity: `phone-${From}`,
                name: `Phone-${From}`
            });
            
            token.addGrant({
                roomJoin: true,
                room: roomName,
                canPublish: true,
                canSubscribe: true,
            });
            
            const livekitToken = token.toJwt();
            
            const fallbackTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Connect>
        <Room participantIdentity="phone-${From}" 
              token="${livekitToken}">
            ${roomName}
        </Room>
    </Connect>
</Response>`;
            
            console.log(`✅ Fallback Room TwiML sent`);
            res.set('Content-Type', 'text/xml');
            res.send(fallbackTwiml);
            
        } catch (fallbackError) {
            console.error('❌ Fallback also failed:', fallbackError);
            
            const errorTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Say>We are experiencing technical difficulties. Please try again later.</Say>
    <Hangup/>
</Response>`;
            
            res.set('Content-Type', 'text/xml');
            res.send(errorTwiml);
        }
    }
});
// Twilio Event Webhook for Room events
app.post('/twilio-events', (req, res) => {
    console.log('📡 TWILIO ROOM EVENT:', JSON.stringify(req.body, null, 2));
    res.status(200).send('OK');
});

// Twilio Voice Webhook (for incoming calls)
app.post('/twilio-voice', (req, res) => {
    const { To, From, CallSid } = req.body;
    console.log(`📞 INCOMING CALL to ${To} from ${From}, CallSid: ${CallSid}`);
    
    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Say>This number is for outgoing calls only. Goodbye.</Say>
    <Hangup/>
</Response>`;
    
    res.set('Content-Type', 'text/xml');
    res.send(twiml);
});

// Generate LiveKit token
app.post('/generate-token', (req, res) => {
    try {
        const { roomName, participantName } = req.body;
        
        if (!apiKey || !apiSecret) {
            return res.status(500).json({ error: 'LiveKit credentials not configured' });
        }
        
        const token = new AccessToken(apiKey, apiSecret, {
            identity: participantName || 'web-user',
        });
        
        token.addGrant({
            roomJoin: true,
            room: roomName,
            canPublish: true,
            canSubscribe: true,
        });
        
        res.json({ 
            token: token.toJwt(),
            serverUrl: liveKitUrl
        });
        
    } catch (error) {
        console.error('Error generating token:', error);
        res.status(500).json({ error: 'Failed to generate token' });
    }
});

// Initiate phone call
app.post('/call-phone', async (req, res) => {
    try {
        const { phoneNumber, roomName } = req.body;
        
        if (!phoneNumber || !phoneNumber.startsWith('+')) {
            return res.status(400).json({ 
                success: false, 
                error: 'Valid phone number required (E.164 format: +1234567890)' 
            });
        }

        console.log(`📞 INITIATING CALL to ${phoneNumber} for room ${roomName}`);

        if (!twilioClient) {
            return res.status(500).json({
                success: false,
                error: 'Twilio not configured'
            });
        }

        const publicUrl = 'https://foppishly-gnathic-mustafa.ngrok-free.dev';
        
        const call = await twilioClient.calls.create({
            url: `${publicUrl}/call-handler?roomName=${encodeURIComponent(roomName)}`,
            to: phoneNumber,
            from: twilioPhoneNumber,
            timeout: 30,
            statusCallback: `${publicUrl}/call-status`,
            statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
            statusCallbackMethod: 'POST'
        });

        const callInfo = {
            callId: call.sid,
            phoneNumber,
            roomName,
            status: 'initiated',
            startTime: new Date(),
            twilioCallSid: call.sid
        };

        activeCalls.set(call.sid, callInfo);
        activeCalls.set(roomName, callInfo);

        console.log(`✅ Twilio call initiated: ${call.sid}`);
        
        res.json({
            success: true,
            callId: call.sid,
            message: `Calling ${phoneNumber}`,
            roomName: roomName,
            twilioCallSid: call.sid
        });

    } catch (error) {
        console.error('❌ Twilio call failed:', error);
        res.status(400).json({
            success: false,
            error: error.message
        });
    }
});

// Call Status Webhook
app.post('/call-status', (req, res) => {
    const { CallSid, CallStatus, To, From, CallDuration } = req.body;
    console.log(`📞 CALL STATUS: ${CallSid} - ${CallStatus}`);
    console.log(`   From: ${From}, To: ${To}, Duration: ${CallDuration}`);
    
    const callInfo = activeCalls.get(CallSid);
    if (callInfo) {
        callInfo.status = CallStatus;
        console.log(`   Room: ${callInfo.roomName}, Status: ${CallStatus}`);
        
        if (CallStatus === 'answered') {
            console.log(`✅ PHONE ANSWERED! Should join LiveKit room: ${callInfo.roomName}`);
        }
        
        if (CallStatus === 'completed' || CallStatus === 'failed' || CallStatus === 'busy' || CallStatus === 'no-answer') {
            // Clean up completed calls
            activeCalls.delete(CallSid);
            activeCalls.delete(callInfo.roomName);
            console.log(`🗑️  Cleaned up call: ${CallSid}`);
        }
    }
    
    res.status(200).send('OK');
});

// Hang up call
app.post('/hang-up', async (req, res) => {
    try {
        const { roomName } = req.body;
        const call = activeCalls.get(roomName);

        if (call && call.twilioCallSid) {
            await twilioClient.calls(call.twilioCallSid).update({ status: 'completed' });
            console.log(`✅ Twilio call ended: ${call.twilioCallSid}`);
            
            // Clean up
            activeCalls.delete(call.twilioCallSid);
            activeCalls.delete(roomName);
        }

        res.json({ success: true, message: 'Call ended' });
        
    } catch (error) {
        console.error('Hangup error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Debug endpoint
app.get('/debug-calls', (req, res) => {
    res.json({
        activeCalls: Array.from(activeCalls.entries()),
        total: activeCalls.size
    });
});

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        livekit: apiKey ? 'CONFIGURED' : 'MISSING',
        twilio: twilioClient ? 'CONFIGURED' : 'MISSING',
        timestamp: new Date().toISOString()
    });
});

app.listen(port, () => {
    console.log(`🚀 Server running on http://localhost:${port}`);
    console.log(`🌐 Public URL: https://foppishly-gnathic-mustafa.ngrok-free.dev`);
    console.log(`☁️  LiveKit: ${apiKey ? 'CONFIGURED' : 'NOT CONFIGURED'}`);
    console.log(`📞 Twilio: ${twilioClient ? 'CONFIGURED' : 'NOT CONFIGURED'}`);
    console.log(`🔧 Test endpoints:`);
    console.log(`   - https://foppishly-gnathic-mustafa.ngrok-free.dev/health`);
    console.log(`   - https://foppishly-gnathic-mustafa.ngrok-free.dev/call-handler?roomName=test-room`);
    console.log(`   - http://localhost:${port}/test-livekit`);
});