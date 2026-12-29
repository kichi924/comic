App({
  globalData: { store: require('./store/project') },
  onLaunch() { wx.setKeepScreenOn({ keepScreenOn: false }) }
})
