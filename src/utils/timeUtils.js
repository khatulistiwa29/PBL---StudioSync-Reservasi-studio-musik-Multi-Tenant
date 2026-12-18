/**
 * Time and schedule utilities for StudioSync reservation slots
 */

function normalizeTime(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;

  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3] || 0);

  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
    return null;
  }

  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

function timeToMinutes(timeStr) {
  const norm = normalizeTime(timeStr);
  if (!norm) return null;
  const [hh, mm] = norm.split(':').map(Number);
  return hh * 60 + mm;
}

function minutesToTime(totalMinutes) {
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

function computeEndTime(startTime, durationHours) {
  const startMin = timeToMinutes(startTime);
  if (startMin === null) return null;
  const endMin = startMin + durationHours * 60;
  // Allow ending up to 24:00? MySQL TIME accepts 24:00:00, or cap at 23:59/24:00
  if (endMin > 24 * 60) return null;
  return minutesToTime(endMin);
}

function isWithinOperatingHours(startTime, endTime, openTime, closeTime) {
  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  const openMin = timeToMinutes(openTime);
  const closeMin = timeToMinutes(closeTime);
  if ([startMin, endMin, openMin, closeMin].some((v) => v === null)) {
    return false;
  }
  return startMin >= openMin && endMin <= closeMin && endMin > startMin;
}

function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function generateHourlySlots(openTime, closeTime) {
  const openMin = timeToMinutes(openTime);
  const closeMin = timeToMinutes(closeTime);
  if (openMin === null || closeMin === null || closeMin <= openMin) {
    return [];
  }

  const slots = [];
  for (let m = openMin; m + 60 <= closeMin; m += 60) {
    slots.push({
      start_time: minutesToTime(m),
      end_time: minutesToTime(m + 60),
      label: minutesToTime(m).slice(0, 5)
    });
  }
  return slots;
}

module.exports = {
  normalizeTime,
  timeToMinutes,
  minutesToTime,
  computeEndTime,
  isWithinOperatingHours,
  isValidDateString,
  getTodayDateString,
  generateHourlySlots
};
