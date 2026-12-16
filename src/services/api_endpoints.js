/**
 * ============================================================================
 * ATHAR ROBOT API CLIENT (SDK)
 * ============================================================================
 * ملف ربط الواجهة الأمامية (Frontend) مع متحكم الروبوت (ESP32-S3)
 * الشبكة الافتراضية (AP Mode):
 *   - Wi-Fi SSID: ATHAR-ROBOT
 *   - Password:  12345678
 *   - Base URL:  http://192.168.4.1
 * ============================================================================
 */

class AtharRobotAPI {
  /**
   * @param {string} [baseUrl='http://192.168.4.1'] - عنوان IP الخاص بالروبوت
   * @param {number} [timeoutMs=2000] - أقصى زمن انتظار لكل طلب
   */
  constructor(baseUrl = 'http://192.168.4.1', timeoutMs = 2000) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
  }

  /**
   * دالة داخلية لإرسال الطلبات ومعالجة الأخطاء
   * @private
   */
  async _request(endpoint, method = 'GET', body = null) {
    const options = {
      method,
      headers: {
        'Accept': 'application/json',
      },
    };

    if (body !== null) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    // never wait forever when the robot is off / out of Wi-Fi range
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, { ...options, signal: controller.signal });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || `HTTP Error ${response.status}`);
      }

      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  // ==========================================================================
  // 1. قراءة البيانات والحساسات (TELEMETRY)
  // ==========================================================================

  /**
   * جلب الحالة اللحظية الكاملة للروبوت وقراءات الحساسات والبطارية
   * Endpoint: GET /api/telemetry
   *
   * @returns {Promise<{
   *   hardwareMode: "REAL_L298N" | "WOKWI_SIM",
   *   mode: "AUTO" | "MANUAL" | "MANUAL_STOP",
   *   powerMode: "NORMAL" | "SAFE_MODE" | "CRITICAL_RETURN",
   *   state: "FOLLOWING" | "STOP_ARTIFACT" | "TURN_AUDIENCE" | "EXPLAINING" | "WAITING_QA" | "TURN_BACK" | "CLEAR_LINE" | "RETURN_UTURN" | "RETURNING_START" | "CHARGING" | "BATTERY_DEAD" | "E_STOP" | "MANUAL",
   *   direction: string,
   *   speed: number,
   *   artifacts: number,
   *   distanceCm: number,
   *   controlLoopUs: number,
   *   ir: [number, number, number, number, number],
   *   battery: {
   *     percent: number,
   *     voltage: number,
   *     current: number,
   *     sensorOk: boolean
   *   },
   *   tuning: {
   *     kp: number,
   *     kd: number,
   *     normalSpeed: number,
   *     safeSpeed: number,
   *     turnSpeed: number,
   *     turn180Ms: number,
   *     obstacleStopCm: number,
   *     irBlackIsHigh: boolean
   *   },
   *   motor: {
   *     leftIn1: number, leftIn2: number, leftPwm: number,
   *     rightIn1: number, rightIn2: number, rightPwm: number,
   *     invertLeft: boolean, invertRight: boolean, swapSides: boolean, brakeOnStop: boolean,
   *     leftScale: number, rightScale: number, minPwm: number
   *   }
   * }>}
   */
  async getTelemetry() {
    return this._request('/api/telemetry', 'GET');
  }

  // ==========================================================================
  // 2. الأوامر الرئيسية وأوضاع التشغيل (COMMANDS)
  // ==========================================================================

  /**
   * إرسال أمر تحكم عام للروبوت
   * Endpoint: POST /api/command
   *
   * @param {"E_STOP" | "MANUAL" | "AUDIO_DONE" | "AUTO" | "RESUME" | "RETURN_CHARGE" | "RESET_BATTERY"} command
   * @returns {Promise<{ ok: boolean, applied: string, state: string }>}
   */
  async sendCommand(command) {
    // firmware v3+ reads `cmd`, older builds read `command` → send both so every build understands it
    return this._request('/api/command', 'POST', { cmd: command, command });
  }

  /** إيقاف طوارئ فوري (يوقف المواتير ويمنع الحركة اليدوية حتى يتم إرسال RESUME أو AUTO) */
  emergencyStop() {
    return this.sendCommand('E_STOP');
  }

  /** تحويل الروبوت إلى وضع التحكم اليدوي (MANUAL) */
  setManualMode() {
    return this.sendCommand('MANUAL');
  }

  /** تحويل الروبوت إلى الوضع التلقائي لتتبع الخط (AUTO / RESUME) */
  setAutoMode() {
    return this.sendCommand('AUTO');
  }

  /** إشعار الروبوت بانتهاء الصوت/الشرح عند القطعة الأثرية ليلتف ويكمل مساره */
  notifyAudioDone() {
    return this.sendCommand('AUDIO_DONE');
  }

  /** أمر للروبوت بالالتفاف والعودة إلى نقطة البداية للشحن */
  returnToCharge() {
    return this.sendCommand('RETURN_CHARGE');
  }

  /** إعادة ضبط قراءة البطارية إلى 100% (مفيد للاختبار أو بعد تغيير البطارية) */
  resetBattery() {
    return this.sendCommand('RESET_BATTERY');
  }

  // ==========================================================================
  // 3. التحكم اليدوي في المواتير (MANUAL DRIVE)
  // ==========================================================================

  /**
   * تحريك الروبوت يدوياً بتحديد سرعة واتجاه كل جنب
   * Endpoint: POST /api/manual
   *
   * @important
   * الروبوت مزود بنظام أمان (Deadman Switch): يتوقف تلقائياً إذا مرت 600ms دون استلام أمر جديد.
   * لذلك أثناء الضغط المستمر على زر الحركة في الواجهة، يجب إرسال هذا الطلب كل 200ms إلى 300ms.
   *
   * @param {number} left  - سرعة الجنب الشمال: من -255 (خلف بأقصى سرعة) إلى 255 (أمام بأقصى سرعة)، و 0 للتوقف
   * @param {number} right - سرعة الجنب اليمين: من -255 (خلف بأقصى سرعة) إلى 255 (أمام بأقصى سرعة)، و 0 للتوقف
   * @returns {Promise<{ ok: boolean, left: number, right: number, state: "MANUAL" }>}
   * @throws {Error} يرمي خطأ (HTTP 409) إذا كان الروبوت في حالة E_STOP
   */
  async driveManual(left, right) {
    return this._request('/api/manual', 'POST', { left, right });
  }

  /**
   * دوال مساعدة جاهزة لأزرار الاتجاهات (D-Pad / Joystick)
   */
  moveForward(speed = 90)  { return this.driveManual(speed, speed); }
  moveBackward(speed = 90) { return this.driveManual(-speed, -speed); }
  turnLeft(speed = 100)     { return this.driveManual(-speed, speed); }
  turnRight(speed = 100)    { return this.driveManual(speed, -speed); }
  stopManual()              { return this.driveManual(0, 0); }

  // ==========================================================================
  // 4. ضبط المعايير وحفظها في الذاكرة الدائمة (LIVE TUNING)
  // ==========================================================================

  /**
   * تعديل معاملات التحكم والسرعات لحظياً مع إمكانية حفظها في ذاكرة الـ ESP32 (NVS)
   * Endpoint: POST /api/tuning
   *
   * @param {Object} params - يمكنك إرسال حقل واحد أو أكثر (أي حقل غير مرسل يحتفظ بقيمته الحالية)
   * @param {number} [params.kp]             - معامل التناسب لتتبع الخط (0.0 إلى 120.0)
   * @param {number} [params.kd]             - معامل التفاضل لتتبع الخط (0.0 إلى 120.0)
   * @param {number} [params.normalSpeed]    - السرعة العادية (60 إلى 255)
   * @param {number} [params.safeSpeed]      - سرعة توفير الطاقة عند انخفاض البطارية (50 إلى 200)
   * @param {number} [params.turnSpeed]      - سرعة الدوران حول النفس (60 إلى 255)
   * @param {number} [params.turn180Ms]      - زمن الدوران 180 درجة بالمللي ثانية (200 إلى 5000)
   * @param {number} [params.obstacleStopCm] - مسافة التوقف قبل العوائق بالسنتيمتر (5.0 إلى 100.0)
   * @param {boolean} [params.irBlackIsHigh] - قطبية حساسات الـ IR: true = الخط الأسود يعطي HIGH
   * @param {boolean} [params.save=false]    - true لحفظ الإعدادات في ذاكرة الفلاش لتبقى بعد إعادة التشغيل
   * @returns {Promise<{ ok: boolean, saved: boolean }>}
   */
  async updateTuning(params) {
    return this._request('/api/tuning', 'POST', params);
  }

  // ==========================================================================
  // 5. إعدادات واتجاهات المواتير (MOTOR CONFIG)
  // ==========================================================================

  /**
   * عكس / تبديل / معايرة المواتير بدون إعادة رفع الكود
   * Endpoint: POST /api/motor-config
   *
   * @param {Object} params
   * @param {boolean} [params.invertLeft]  - عكس اتجاه الجنب الشمال
   * @param {boolean} [params.invertRight] - عكس اتجاه الجنب اليمين
   * @param {boolean} [params.swapSides]   - تبديل الجنبين (يمين ↔ شمال)
   * @param {boolean} [params.brakeOnStop] - true = فرملة نشطة (HIGH/HIGH) · false = توقف حر (LOW/LOW)
   * @param {number}  [params.leftScale]   - قوة الشمال % (50 إلى 100)
   * @param {number}  [params.rightScale]  - قوة اليمين % (50 إلى 100)
   * @param {number}  [params.minPwm]      - أقل PWM لتعويض الاحتكاك (0 إلى 150)
   * @param {boolean} [params.save=false]  - true للحفظ في ذاكرة الفلاش
   * @returns {Promise<{ ok: boolean, saved: boolean, invertLeft: boolean, invertRight: boolean, swapSides: boolean, leftScale: number, rightScale: number, minPwm: number }>}
   */
  async updateMotorConfig(params) {
    return this._request('/api/motor-config', 'POST', params);
  }
}

// ============================================================================
// أمثلة عملية لمبرمج الـ Frontend لكيفية الاستخدام
// ============================================================================
/*
const robot = new AtharRobotAPI('http://192.168.4.1');

// 1. تحديث الواجهة ببيانات الروبوت كل 300 مللي ثانية
setInterval(async () => {
  try {
    const data = await robot.getTelemetry();
    console.log('الحالة:', data.state, 'البطارية:', data.battery.percent + '%', 'المسافة:', data.distanceCm);
  } catch (err) {
    console.error('فقد الاتصال بالروبوت:', err.message);
  }
}, 300);

// 2. مثال التحكم اليدوي المستمر أثناء الضغط على زر "أمام" (Hold Button)
let driveInterval = null;
function onForwardButtonDown() {
  robot.moveForward(200);
  driveInterval = setInterval(() => robot.moveForward(200), 250); // أقل من 600ms
}
function onForwardButtonUp() {
  clearInterval(driveInterval);
  robot.stopManual();
}

// 3. مثال عند انتهاء ملف الصوت الخاص بالشرح في الموقع
audioPlayer.onended = async () => {
  await robot.notifyAudioDone();
};

// 4. مثال حفظ إعدادات الـ PID الجديدة في ذاكرة الروبوت
await robot.updateTuning({
  kp: 30.5,
  kd: 15.0,
  normalSpeed: 200,
  save: true
});
*/

export default AtharRobotAPI;