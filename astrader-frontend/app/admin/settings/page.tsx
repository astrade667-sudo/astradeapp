'use client'

import { useState, useEffect } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { Settings, User, TrendingUp, Shield, CreditCard } from 'lucide-react'
import {
  getAdminUsers,
  getPlatformSettings,
  updatePlatformSetting,
  getUserSettings,
  updateUserSettings,
  type PlatformSetting,
  type UserSettings
} from '@/lib/api/trading'
import PaymentMethodsSettings from '@/components/admin/PaymentMethodsSettings'

interface AdminUser {
  id: string
  full_name: string
  email: string
}

export default function SettingsPage() {
  const [platformSettings, setPlatformSettings] = useState<Record<string, string>>({})
  const [selectedUserId, setSelectedUserId] = useState('')
  const [users, setUsers] = useState<AdminUser[]>([])
  const [userSettings, setUserSettings] = useState<UserSettings>({
    custom_brokerage_rate: null,
    custom_margin_multiplier: null,
    daily_trade_limit: null,
    weekly_trade_limit: null,
    max_position_size: null,
    status: 'active'
  })
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    loadPlatformSettings()
    loadUsers()
  }, [])

  const loadPlatformSettings = async () => {
    try {
      const result = await getPlatformSettings()

      if (result.success && result.data) {
        const settingsObj: Record<string, string> = {}
        result.data.settings.forEach((s: PlatformSetting) => {
          settingsObj[s.setting_key] = s.setting_value
        })
        setPlatformSettings(settingsObj)
      } else {
        toast.error(result.error || 'Failed to load platform settings')
      }
    } catch (error) {
      console.error('Error loading platform settings:', error)
      toast.error('Failed to load platform settings')
    }
  }

  const loadUsers = async () => {
    try {
      const result = await getAdminUsers(1, 100)
      if (result.success && result.data) {
        setUsers(result.data.users || [])
      } else {
        const errorMsg = typeof result.error === 'string' ? result.error : 'Failed to load users'
        toast.error(errorMsg)
      }
    } catch (error) {
      console.error('Error loading users:', error)
      const errorMsg = error instanceof Error ? error.message : 'Failed to load users'
      toast.error(errorMsg)
    }
  }

  const loadUserSettings = async (userId: string) => {
    try {
      const result = await getUserSettings(userId)

      if (result.success && result.data) {
        setUserSettings({
          custom_brokerage_rate: result.data.custom_brokerage_rate,
          custom_margin_multiplier: result.data.custom_margin_multiplier,
          daily_trade_limit: result.data.daily_trade_limit,
          weekly_trade_limit: result.data.weekly_trade_limit,
          max_position_size: result.data.max_position_size,
          status: result.data.status || 'active'
        })
      } else {
        toast.error(result.error || 'Failed to load user settings')
      }
    } catch (error) {
      console.error('Error loading user settings:', error)
      toast.error('Failed to load user settings')
    }
  }

  const [updatingKey, setUpdatingKey] = useState<string | null>(null)

  const handlePlatformSettingUpdate = async (key: string, value: string) => {
    setUpdatingKey(key)
    try {
      const result = await updatePlatformSetting(key, value)

      if (result.success) {
        toast.success('Platform setting updated')
        loadPlatformSettings()
      } else {
        toast.error(result.error || 'Failed to update setting')
      }
    } catch (error) {
      console.error('Error updating setting:', error)
      toast.error('Failed to update setting')
    } finally {
      setUpdatingKey(null)
    }
  }

  const handleUserSettingsUpdate = async () => {
    if (!selectedUserId) {
      toast.error('Please select a user first')
      return
    }

    setLoading(true)

    try {
      const payload: Partial<UserSettings> = { status: userSettings.status }

      if (userSettings.custom_brokerage_rate !== null) {
        payload.custom_brokerage_rate = userSettings.custom_brokerage_rate
      }
      if (userSettings.custom_margin_multiplier !== null) {
        payload.custom_margin_multiplier = userSettings.custom_margin_multiplier
      }
      if (userSettings.daily_trade_limit !== null) {
        payload.daily_trade_limit = userSettings.daily_trade_limit
      }
      if (userSettings.weekly_trade_limit !== null) {
        payload.weekly_trade_limit = userSettings.weekly_trade_limit
      }
      if (userSettings.max_position_size !== null) {
        payload.max_position_size = userSettings.max_position_size
      }

      const result = await updateUserSettings(selectedUserId, payload)

      if (result.success) {
        toast.success('User settings updated successfully')
      } else {
        toast.error(result.error || 'Failed to update user settings')
      }
    } catch (error) {
      console.error('Error updating user settings:', error)
      toast.error('Failed to update user settings')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold text-gray-100 flex items-center gap-2">
          <Settings className="w-7 h-7 text-indigo-400" />
          Platform Settings
        </h1>
        <p className="text-gray-400 text-sm mt-1">
          Configure platform-wide and user-specific trading parameters
        </p>
      </div>

      <Tabs defaultValue="platform" className="space-y-6">
        <TabsList className="bg-gray-800 border border-gray-600 p-1">
          <TabsTrigger value="platform" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
            <TrendingUp className="w-4 h-4 mr-2" />
            Platform-Wide
          </TabsTrigger>
          <TabsTrigger value="user" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
            <User className="w-4 h-4 mr-2" />
            User-Specific
          </TabsTrigger>
          <TabsTrigger value="payments" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
            <CreditCard className="w-4 h-4 mr-2" />
            Payments
          </TabsTrigger>
        </TabsList>

        {/* Platform-Wide Settings Tab */}
        <TabsContent value="platform" className="space-y-4">
          <Card className="bg-gray-800 border-gray-600">
            <CardHeader>
              <CardTitle className="text-gray-100">Brokerage Settings</CardTitle>
              <CardDescription className="text-gray-400">
                Configure platform-wide brokerage rates and minimums
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label className="text-gray-300">Flat Brokerage Per Trade (₹)</Label>
                <p className="text-xs text-gray-500 mt-1">Applied to every trade regardless of order value</p>
                <div className="flex gap-2 mt-2">
                  <Input
                    type="number"
                    step="1"
                    value={platformSettings.flat_brokerage_amount || ''}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      flat_brokerage_amount: e.target.value
                    })}
                    placeholder="50"
                    className="bg-gray-700 border-gray-600 text-gray-100"
                  />
                  <Button
                    onClick={() => handlePlatformSettingUpdate('flat_brokerage_amount', platformSettings.flat_brokerage_amount)}
                    disabled={updatingKey === 'flat_brokerage_amount'}
                    className="bg-indigo-500 text-white hover:bg-indigo-600 min-w-[80px]"
                  >
                    {updatingKey === 'flat_brokerage_amount' ? 'Saving...' : 'Update'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-gray-800 border-gray-600">
            <CardHeader>
              <CardTitle className="text-gray-100">Margin Requirements</CardTitle>
              <CardDescription className="text-gray-400">
                Configure margin rates for different position types
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label className="text-gray-300">Intraday Margin (%)</Label>
                <div className="flex gap-2 mt-2">
                  <Input
                    type="number"
                    step="1"
                    value={platformSettings.intraday_margin_rate ? (parseFloat(platformSettings.intraday_margin_rate) * 100).toFixed(0) : ''}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intraday_margin_rate: (parseFloat(e.target.value) / 100).toString()
                    })}
                    className="bg-gray-700 border-gray-600 text-gray-100"
                  />
                  <Button
                    onClick={() => handlePlatformSettingUpdate('intraday_margin_rate', platformSettings.intraday_margin_rate)}
                    disabled={updatingKey === 'intraday_margin_rate'}
                    className="bg-indigo-500 text-white hover:bg-indigo-600 min-w-[80px]"
                  >
                    {updatingKey === 'intraday_margin_rate' ? 'Saving...' : 'Update'}
                  </Button>
                </div>
              </div>

              <div>
                <Label className="text-gray-300">Carry Forward Margin (%)</Label>
                <div className="flex gap-2 mt-2">
                  <Input
                    type="number"
                    step="1"
                    value={platformSettings.carryforward_margin_rate ? (parseFloat(platformSettings.carryforward_margin_rate) * 100).toFixed(0) : ''}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      carryforward_margin_rate: (parseFloat(e.target.value) / 100).toString()
                    })}
                    className="bg-gray-700 border-gray-600 text-gray-100"
                  />
                  <Button
                    onClick={() => handlePlatformSettingUpdate('carryforward_margin_rate', platformSettings.carryforward_margin_rate)}
                    disabled={updatingKey === 'carryforward_margin_rate'}
                    className="bg-indigo-500 text-white hover:bg-indigo-600 min-w-[80px]"
                  >
                    {updatingKey === 'carryforward_margin_rate' ? 'Saving...' : 'Update'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* User-Specific Settings Tab */}
        <TabsContent value="user" className="space-y-4">
          <Card className="bg-gray-800 border-gray-600">
            <CardHeader>
              <CardTitle className="text-gray-100">Select User</CardTitle>
              <CardDescription className="text-gray-400">
                Choose a user to customize their trading settings
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Select
                value={selectedUserId}
                onValueChange={(value) => {
                  setSelectedUserId(value)
                  loadUserSettings(value)
                }}
              >
                <SelectTrigger className="bg-gray-700 border-gray-600 text-gray-100">
                  <SelectValue placeholder="Select a user..." />
                </SelectTrigger>
                <SelectContent className="bg-gray-700 border-gray-600">
                  {users.map((user) => (
                    <SelectItem key={user.id} value={user.id} className="text-gray-100">
                      {user.full_name || user.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {selectedUserId && (
            <>
              <Card className="bg-gray-800 border-gray-600">
                <CardHeader>
                  <CardTitle className="text-gray-100">Custom Brokerage & Margin</CardTitle>
                  <CardDescription className="text-gray-400">
                    Override platform defaults for this user (leave empty to use defaults)
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label className="text-gray-300">Custom Brokerage Rate</Label>
                    <p className="text-xs text-gray-500 mt-1">Not currently used — all users pay the platform flat brokerage</p>
                    <Input
                      type="number"
                      step="0.0001"
                      value={userSettings.custom_brokerage_rate !== null ? userSettings.custom_brokerage_rate : ''}
                      onChange={(e) => setUserSettings({
                        ...userSettings,
                        custom_brokerage_rate: e.target.value ? parseFloat(e.target.value) : null
                      })}
                      placeholder="Not used — platform flat brokerage applies"
                      disabled
                      className="bg-gray-700 border-gray-600 text-gray-100 mt-2 opacity-50"
                    />
                  </div>

                  <div>
                    <Label className="text-gray-300">Margin Multiplier</Label>
                    <Input
                      type="number"
                      step="0.1"
                      value={userSettings.custom_margin_multiplier !== null ? userSettings.custom_margin_multiplier : ''}
                      onChange={(e) => setUserSettings({
                        ...userSettings,
                        custom_margin_multiplier: e.target.value ? parseFloat(e.target.value) : null
                      })}
                      placeholder="1.0 = default, 2.0 = double margin"
                      className="bg-gray-700 border-gray-600 text-gray-100 mt-2"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-gray-800 border-gray-600">
                <CardHeader>
                  <CardTitle className="text-gray-100">Trading Limits</CardTitle>
                  <CardDescription className="text-gray-400">
                    Set maximum trade volumes for risk management
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label className="text-gray-300">Daily Trade Limit (₹)</Label>
                    <Input
                      type="number"
                      step="1000"
                      value={userSettings.daily_trade_limit !== null ? userSettings.daily_trade_limit : ''}
                      onChange={(e) => setUserSettings({
                        ...userSettings,
                        daily_trade_limit: e.target.value ? parseFloat(e.target.value) : null
                      })}
                      placeholder="Leave empty for no limit"
                      className="bg-gray-700 border-gray-600 text-gray-100 mt-2"
                    />
                  </div>

                  <div>
                    <Label className="text-gray-300">Weekly Trade Limit (₹)</Label>
                    <Input
                      type="number"
                      step="5000"
                      value={userSettings.weekly_trade_limit !== null ? userSettings.weekly_trade_limit : ''}
                      onChange={(e) => setUserSettings({
                        ...userSettings,
                        weekly_trade_limit: e.target.value ? parseFloat(e.target.value) : null
                      })}
                      placeholder="Leave empty for no limit"
                      className="bg-gray-700 border-gray-600 text-gray-100 mt-2"
                    />
                  </div>

                  <div>
                    <Label className="text-gray-300">Max Position Size (₹)</Label>
                    <Input
                      type="number"
                      step="1000"
                      value={userSettings.max_position_size !== null ? userSettings.max_position_size : ''}
                      onChange={(e) => setUserSettings({
                        ...userSettings,
                        max_position_size: e.target.value ? parseFloat(e.target.value) : null
                      })}
                      placeholder="Leave empty for no limit"
                      className="bg-gray-700 border-gray-600 text-gray-100 mt-2"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-gray-800 border-gray-600">
                <CardHeader>
                  <CardTitle className="text-gray-100 flex items-center gap-2">
                    <Shield className="w-5 h-5" />
                    Account Status
                  </CardTitle>
                  <CardDescription className="text-gray-400">
                    Control user access to trading features
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Select
                    value={userSettings.status}
                    onValueChange={(value) => setUserSettings({ ...userSettings, status: value })}
                  >
                    <SelectTrigger className="bg-gray-700 border-gray-600 text-gray-100">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-gray-700 border-gray-600">
                      <SelectItem value="active" className="text-gray-100">Active</SelectItem>
                      <SelectItem value="suspended" className="text-gray-100">Suspended</SelectItem>
                      <SelectItem value="blocked" className="text-gray-100">Blocked</SelectItem>
                    </SelectContent>
                  </Select>
                </CardContent>
              </Card>

              <Button
                onClick={handleUserSettingsUpdate}
                disabled={loading}
                className="w-full bg-indigo-500 text-white hover:bg-indigo-600"
              >
                {loading ? 'Saving...' : 'Save User Settings'}
              </Button>
            </>
          )}
        </TabsContent>

        {/* Deposit Payment Details Tab */}
        <TabsContent value="payments" className="space-y-4">
          <PaymentMethodsSettings />
        </TabsContent>
      </Tabs>
    </div>
  )
}
