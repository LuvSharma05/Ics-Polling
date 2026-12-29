/**
 * Fixed clinic settings for the POC. Everything about opening hours lives
 * here, so it can later be replaced by each clinic's own settings.
 * All times are clinic-local (IST).
 */
const clinic = {
  timeZone: 'Asia/Kolkata',
  utcOffset: '+05:30', // IST has no daylight saving, so a fixed offset is safe

  // 0 = Sunday ... 6 = Saturday
  workingDays: [1, 2, 3, 4, 5, 6],

  open: '09:00',
  close: '20:00',
  breaks: [{ from: '13:00', to: '14:00', label: 'lunch' }],

  slotMinutes: 30,

  periods: {
    morning: { from: '09:00', to: '13:00' },
    afternoon: { from: '14:00', to: '17:00' },
    evening: { from: '17:00', to: '20:00' },
    any: { from: '09:00', to: '20:00' },
  },

  // How many patients one slot can hold (1 = one doctor, one chair).
  capacity: 1,

  // An event whose title matches this blocks the whole day,
  // even though Practo stores leave as a short 30-minute entry.
  leavePattern: /\bon leave\b/i,
};

module.exports = clinic;
