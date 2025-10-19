class WebToPhoneCall {
    constructor() {
        console.log('WebToPhoneCall constructor called');
        
        // Wait for LiveKit to be available and find the Room class
        this.waitForLiveKit().then(() => {
            this.initializeApp();
        }).catch(error => {
            console.error('LiveKit never became available:', error);
            this.showError('LiveKit client failed to load: ' + error.message);
        });
    }
    
    waitForLiveKit() {
        return new Promise((resolve, reject) => {
            let attempts = 0;
            const checkLiveKit = () => {
                attempts++;
                
                // Try multiple ways to find the Room class
                const RoomClass = this.findRoomClass();
                
                if (RoomClass) {
                    console.log('✅ Room class found after', attempts, 'attempts:', RoomClass);
                    window.LiveKitRoom = RoomClass; // Make it globally available
                    resolve();
                } else if (attempts > 50) {
                    reject(new Error('Room class not found after timeout. Available: ' + 
                        JSON.stringify(this.getAvailableLiveKitExports())));
                } else {
                    setTimeout(checkLiveKit, 100);
                }
            };
            checkLiveKit();
        });
    }
    
    findRoomClass() {
        if (!window.LiveKitClient) return null;
        
        // Try different possible export patterns
        const possiblePaths = [
            () => window.LiveKitClient.Room,
            () => window.LiveKitClient.default?.Room,
            () => window.LiveKitClient.default,
            () => window.LiveKitClient.LiveKitRoom,
            () => window.LiveKitClient.Room || window.LiveKitClient.default
        ];
        
        for (const path of possiblePaths) {
            try {
                const roomClass = path();
                if (roomClass && typeof roomClass === 'function' && roomClass.prototype) {
                    console.log('✅ Found Room class via:', path.toString());
                    return roomClass;
                }
            } catch (e) {
                // Continue to next possible path
            }
        }
        
        return null;
    }
    
    getAvailableLiveKitExports() {
        if (!window.LiveKitClient) return 'LiveKitClient not defined';
        
        const exports = {};
        for (const key in window.LiveKitClient) {
            const value = window.LiveKitClient[key];
            exports[key] = typeof value;
        }
        return exports;
    }
    
    initializeApp() {
        console.log('Initializing WebToPhoneCall app...');
        
        // Check if we found the Room class
        if (!window.LiveKitRoom) {
            console.error('Room class still not available');
            this.showError('LiveKit Room class not found. Available exports: ' + 
                JSON.stringify(this.getAvailableLiveKitExports()));
            return;
        }
        
        try {
            this.phoneInput = document.getElementById('phoneNumber');
            this.connectBtn = document.getElementById('connectBtn');
            this.callBtn = document.getElementById('callBtn');
            this.hangupBtn = document.getElementById('hangupBtn');
            this.statusDiv = document.getElementById('status');
            this.participantsDiv = document.getElementById('participants');
            
            console.log('DOM elements found:', {
                phoneInput: !!this.phoneInput,
                connectBtn: !!this.connectBtn,
                callBtn: !!this.callBtn,
                hangupBtn: !!this.hangupBtn,
                statusDiv: !!this.statusDiv
            });
            
            if (!this.statusDiv) {
                console.error('Status div not found!');
                return;
            }
            
            this.room = null;
            this.isConnected = false;
            
            this.setupEventListeners();
            this.updateStatus('Ready to connect', '');
            
            console.log('WebToPhoneCall initialized successfully with Room class:', window.LiveKitRoom);
            
        } catch (error) {
            console.error('Error during initialization:', error);
            this.showError('Initialization error: ' + error.message);
        }
    }
    
    setupEventListeners() {
        if (this.connectBtn) {
            this.connectBtn.addEventListener('click', () => this.connectToRoom());
        } else {
            console.error('Connect button not found');
        }
        
        if (this.callBtn) {
            this.callBtn.addEventListener('click', () => this.callPhone());
        }
        
        if (this.hangupBtn) {
            this.hangupBtn.addEventListener('click', () => this.hangUp());
        }
    }
    
    async connectToRoom() {
        try {
            this.updateStatus('Connecting to room...');
            
            const serverUrl = 'ws://localhost:7880';
            const roomName = 'test-room';
            const participantName = 'web-user-' + Date.now();
            
            // Get token from backend
            const response = await fetch('http://localhost:3000/generate-token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ roomName, participantName })
            });
            
            if (!response.ok) {
                throw new Error(`Backend error: ${response.status}`);
            }
            
            const data = await response.json();
            const token = data.token;
            
            console.log('Token received, connecting to room...');
            console.log('Using Room class:', window.LiveKitRoom);
            
            // Connect to LiveKit using the found Room class
            this.room = new window.LiveKitRoom();
            
            // Set up event listeners
            this.room
                .on('connected', () => {
                    console.log('Room connected successfully');
                    this.isConnected = true;
                    this.updateStatus('Connected to room!', 'connected');
                    if (this.connectBtn) this.connectBtn.disabled = true;
                    if (this.callBtn) this.callBtn.disabled = false;
                })
                .on('disconnected', () => {
                    console.log('Room disconnected');
                    this.isConnected = false;
                    this.updateStatus('Disconnected from room');
                    this.resetUI();
                });
            
            await this.room.connect(serverUrl, token);
            await this.publishAudio();
            
        } catch (error) {
            console.error('Connection failed:', error);
            this.updateStatus('Connection failed: ' + error.message, 'error');
        }
    }
    
    async publishAudio() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ 
                audio: true
            });
            
            // Find LocalAudioTrack in the same way we found Room
            const LocalAudioTrack = this.findLocalAudioTrack();
            if (!LocalAudioTrack) {
                throw new Error('LocalAudioTrack not found');
            }
            
            const audioTrack = new LocalAudioTrack(
                stream.getAudioTracks()[0]
            );
            
            await this.room.localParticipant.publishTrack(audioTrack);
            console.log('Audio track published successfully');
            
        } catch (error) {
            console.error('Microphone error:', error);
            this.updateStatus('Microphone access denied', 'error');
        }
    }
    
    findLocalAudioTrack() {
        if (!window.LiveKitClient) return null;
        
        const possiblePaths = [
            () => window.LiveKitClient.LocalAudioTrack,
            () => window.LiveKitClient.default?.LocalAudioTrack,
            () => window.LiveKitClient.LocalAudioTrack || window.LiveKitClient.default
        ];
        
        for (const path of possiblePaths) {
            try {
                const trackClass = path();
                if (trackClass && typeof trackClass === 'function') {
                    console.log('✅ Found LocalAudioTrack via:', path.toString());
                    return trackClass;
                }
            } catch (e) {
                // Continue to next possible path
            }
        }
        
        return null;
    }
    
    async callPhone() {
        try {
            const phoneNumber = this.phoneInput.value.trim();
            if (!phoneNumber) {
                alert('Please enter a phone number');
                return;
            }
            
            this.updateStatus(`Calling ${phoneNumber}...`);
            
            const response = await fetch('http://localhost:3000/call-phone', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    phoneNumber: phoneNumber,
                    roomName: this.room.name
                })
            });
            
            const result = await response.json();
            
            if (result.success) {
                this.callBtn.disabled = true;
                this.hangupBtn.disabled = false;
                this.updateStatus(`Calling ${phoneNumber}...`, 'connected');
            } else {
                throw new Error(result.error || 'Call failed');
            }
            
        } catch (error) {
            console.error('Call failed:', error);
            this.updateStatus('Call failed: ' + error.message, 'error');
        }
    }
    
    async hangUp() {
        try {
            this.updateStatus('Hanging up...');
            
            if (this.room) {
                await this.room.disconnect();
            }
            
            this.resetUI();
            this.updateStatus('Call ended');
            
        } catch (error) {
            console.error('Error hanging up:', error);
        }
    }
    
    updateStatus(message, type = '') {
        if (this.statusDiv) {
            this.statusDiv.textContent = message;
            this.statusDiv.className = 'status ' + type;
            console.log('Status:', message);
        }
    }
    
    showError(message) {
        let statusDiv = document.getElementById('status');
        if (!statusDiv) {
            statusDiv = document.createElement('div');
            statusDiv.id = 'status';
            statusDiv.className = 'status error';
            document.querySelector('.container').appendChild(statusDiv);
        }
        statusDiv.textContent = message;
        statusDiv.className = 'status error';
    }
    
    resetUI() {
        if (this.connectBtn) this.connectBtn.disabled = false;
        if (this.callBtn) this.callBtn.disabled = true;
        if (this.hangupBtn) this.hangupBtn.disabled = true;
        this.isConnected = false;
    }
}

// Initialize when script loads
console.log('app.js loaded, creating WebToPhoneCall instance...');
new WebToPhoneCall();