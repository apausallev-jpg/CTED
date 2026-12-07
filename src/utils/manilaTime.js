'use strict';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function getManilaNow() {
  const manilaTime = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' }));
  return {
    manilaTime,
    dayOfWeek: DAY_NAMES[manilaTime.getDay()],
    currentTime: manilaTime.toTimeString().slice(0, 8),
  };
}

module.exports = { getManilaNow };
