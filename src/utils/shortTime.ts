/** "Today 14:19", or "Dec 18 15:44" for an earlier day. */
export const shortTime = (aTime: number | string) => {
    const sDate = new Date(aTime);
    const sTime = sDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return sDate.toDateString() === new Date().toDateString() ? `Today ${sTime}` : `${sDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${sTime}`;
};
