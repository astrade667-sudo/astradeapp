'use client'

import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import {
  Key,
  RefreshCw,
  ExternalLink,
  Copy,
  CheckCircle2,
  Wifi,
  WifiOff,
  Rocket,
  AlertTriangle
} from 'lucide-react'
import { StepCard, StepStatus } from '@/components/admin/StepCard'
import {
  getZerodhaStatus,
  generateZerodhaLoginUrl,
  exchangeZerodhaToken,
  deployZerodhaToken,
  type ZerodhaStatus,
  type ZerodhaExchangeTokenResponse
} from '@/lib/api/trading'

type WizardStep = 1 | 2 | 3 | 4 | 5

export default function ZerodhaTokenPage() {
  // Status state
  const [status, setStatus] = useState<ZerodhaStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)

  // Wizard state
  const [currentStep, setCurrentStep] = useState<WizardStep>(1)
  const [loginUrl, setLoginUrl] = useState('')
  const [redirectUrl, setRedirectUrl] = useState('')
  const [requestToken, setRequestToken] = useState('')
  const [tokenData, setTokenData] = useState<ZerodhaExchangeTokenResponse | null>(null)

  // Loading states
  const [generatingUrl, setGeneratingUrl] = useState(false)
  const [exchangingToken, setExchangingToken] = useState(false)
  const [deploying, setDeploying] = useState(false)
  const [deployed, setDeployed] = useState(false)

  // Error state
  const [stepErrors, setStepErrors] = useState<Record<number, string>>({})

  const fetchStatus = useCallback(async () => {
    setStatusLoading(true)
    try {
      const result = await getZerodhaStatus()
      if (result.success && result.data) {
        setStatus(result.data)
      } else {
        toast.error(result.error || 'Failed to fetch Zerodha status')
      }
    } catch (error) {
      console.error('Error fetching status:', error)
      toast.error('Failed to fetch Zerodha status')
    } finally {
      setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchStatus()
  }, [fetchStatus])

  // Extract request_token from redirect URL
  useEffect(() => {
    if (!redirectUrl) {
      setRequestToken('')
      return
    }

    try {
      // Try URL parsing first
      const url = new URL(redirectUrl)
      const token = url.searchParams.get('request_token')
      if (token) {
        setRequestToken(token)
        setStepErrors(prev => ({ ...prev, 3: '' }))
        return
      }
    } catch {
      // URL parsing failed, try regex
    }

    // Fallback to regex
    const match = redirectUrl.match(/request_token=([^&]+)/)
    if (match) {
      setRequestToken(match[1])
      setStepErrors(prev => ({ ...prev, 3: '' }))
    } else {
      setRequestToken('')
      if (redirectUrl.length > 10) {
        setStepErrors(prev => ({ ...prev, 3: 'Could not extract request_token from URL' }))
      }
    }
  }, [redirectUrl])

  const getStepStatus = (step: WizardStep): StepStatus => {
    if (stepErrors[step]) return 'error'
    if (step < currentStep) return 'completed'
    if (step === currentStep) {
      if (step === 2 && generatingUrl) return 'in_progress'
      if (step === 4 && exchangingToken) return 'in_progress'
      if (step === 5 && deploying) return 'in_progress'
      if (step === 5 && deployed) return 'completed'
      return 'in_progress'
    }
    return 'pending'
  }

  const handleGenerateLoginUrl = async () => {
    setGeneratingUrl(true)
    setStepErrors(prev => ({ ...prev, 2: '' }))

    try {
      const result = await generateZerodhaLoginUrl()
      if (result.success && result.data) {
        setLoginUrl(result.data.login_url)
        setCurrentStep(3)
        toast.success('Login URL generated')
      } else {
        setStepErrors(prev => ({ ...prev, 2: result.error || 'Failed to generate login URL' }))
        toast.error(result.error || 'Failed to generate login URL')
      }
    } catch (error) {
      console.error('Error generating login URL:', error)
      setStepErrors(prev => ({ ...prev, 2: 'Network error' }))
      toast.error('Failed to generate login URL')
    } finally {
      setGeneratingUrl(false)
    }
  }

  const handleExchangeToken = async () => {
    if (!requestToken) {
      toast.error('Please paste the redirect URL first')
      return
    }

    setExchangingToken(true)
    setStepErrors(prev => ({ ...prev, 4: '' }))

    try {
      const result = await exchangeZerodhaToken(requestToken)
      if (result.success && result.data) {
        setTokenData(result.data)
        setCurrentStep(5)
        toast.success(`Token obtained for ${result.data.user_name}`)
      } else {
        setStepErrors(prev => ({ ...prev, 4: result.error || 'Token exchange failed' }))
        toast.error(result.error || 'Token exchange failed')
      }
    } catch (error) {
      console.error('Error exchanging token:', error)
      setStepErrors(prev => ({ ...prev, 4: 'Network error' }))
      toast.error('Token exchange failed')
    } finally {
      setExchangingToken(false)
    }
  }

  const handleDeploy = async () => {
    if (!tokenData?.access_token) {
      toast.error('No access token available')
      return
    }

    setDeploying(true)
    setStepErrors(prev => ({ ...prev, 5: '' }))

    try {
      const result = await deployZerodhaToken(tokenData.access_token)
      if (result.success && result.data?.success) {
        setDeployed(true)
        toast.success(result.data.message)
        // Refresh status after Railway redeploys (takes a bit)
        setTimeout(() => {
          fetchStatus()
        }, 5000)
      } else {
        setStepErrors(prev => ({ ...prev, 5: result.error || 'Deployment failed' }))
        toast.error(result.error || 'Deployment failed')
      }
    } catch (error) {
      console.error('Error deploying token:', error)
      setStepErrors(prev => ({ ...prev, 5: 'Network error' }))
      toast.error('Deployment failed')
    } finally {
      setDeploying(false)
    }
  }

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    toast.success(`${label} copied to clipboard`)
  }

  const resetWizard = () => {
    setCurrentStep(1)
    setLoginUrl('')
    setRedirectUrl('')
    setRequestToken('')
    setTokenData(null)
    setStepErrors({})
    setDeployed(false)
  }

  const maskToken = (token: string) => {
    if (token.length <= 8) return token
    return token.slice(0, 4) + '***' + token.slice(-4)
  }

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-3xl font-bold text-zinc-100 flex items-center gap-2">
          <Key className="w-7 h-7 text-indigo-400" />
          Zerodha Token Manager
        </h1>
        <p className="text-zinc-400 text-sm mt-1">
          Renew your Zerodha access token to restore live market data
        </p>
      </div>

      {/* Current Status Card */}
      <div className="rounded-xl border border-zinc-700 bg-zinc-800/50 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {statusLoading ? (
              <RefreshCw className="w-5 h-5 text-zinc-400 animate-spin" />
            ) : status?.authenticated ? (
              <Wifi className="w-5 h-5 text-green-400" />
            ) : (
              <WifiOff className="w-5 h-5 text-red-400" />
            )}
            <div>
              <h3 className="font-medium text-zinc-200">Connection Status</h3>
              {statusLoading ? (
                <p className="text-sm text-zinc-500">Checking...</p>
              ) : status?.authenticated ? (
                <p className="text-sm text-green-400">
                  Connected as {status.user_name} ({status.user_id})
                </p>
              ) : status?.configured ? (
                <p className="text-sm text-amber-400">
                  Configured but token expired or invalid
                </p>
              ) : (
                <p className="text-sm text-red-400">
                  Not configured
                </p>
              )}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={fetchStatus}
            disabled={statusLoading}
            className="text-zinc-400 hover:text-zinc-200"
          >
            <RefreshCw className={`w-4 h-4 ${statusLoading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Wizard Steps */}
      <div className="mt-8">
        {/* Step 1: Check Status */}
        <StepCard
          stepNumber={1}
          title="Check Status"
          description="Verify current Zerodha connection status"
          status={currentStep > 1 ? 'completed' : 'in_progress'}
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-zinc-400">Provider:</span>
              <span className="text-zinc-200 font-medium">{status?.provider || '-'}</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-zinc-400">Status:</span>
              {status?.authenticated ? (
                <span className="text-green-400 flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" /> Connected
                </span>
              ) : (
                <span className="text-amber-400 flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4" /> Disconnected
                </span>
              )}
            </div>
            {currentStep === 1 && (
              <Button
                onClick={() => setCurrentStep(2)}
                className="mt-4 bg-indigo-500 hover:bg-indigo-600 text-white"
              >
                Start Token Refresh
              </Button>
            )}
          </div>
        </StepCard>

        {/* Step 2: Generate Login URL */}
        <StepCard
          stepNumber={2}
          title="Generate Login URL"
          description="Create a fresh Zerodha OAuth login URL"
          status={getStepStatus(2)}
        >
          {currentStep >= 2 && (
            <div className="space-y-4">
              {stepErrors[2] && (
                <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-3">
                  {stepErrors[2]}
                </div>
              )}

              {!loginUrl ? (
                <Button
                  onClick={handleGenerateLoginUrl}
                  disabled={generatingUrl}
                  className="bg-indigo-500 hover:bg-indigo-600 text-white"
                >
                  {generatingUrl ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    'Generate Login URL'
                  )}
                </Button>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Input
                      value={loginUrl}
                      readOnly
                      className="bg-zinc-900 border-zinc-700 text-zinc-300 font-mono text-sm"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => copyToClipboard(loginUrl, 'Login URL')}
                      className="shrink-0 border-zinc-700 hover:bg-zinc-700"
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                  <Button
                    variant="outline"
                    asChild
                    className="border-zinc-700 hover:bg-zinc-700"
                  >
                    <a href={loginUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="w-4 h-4 mr-2" />
                      Open in New Tab
                    </a>
                  </Button>
                </div>
              )}
            </div>
          )}
        </StepCard>

        {/* Step 3: Authorize & Paste URL */}
        <StepCard
          stepNumber={3}
          title="Authorize & Paste Redirect URL"
          description="Login to Zerodha, authorize the app, then paste the redirect URL here"
          status={getStepStatus(3)}
        >
          {currentStep >= 3 && (
            <div className="space-y-4">
              <div className="text-sm text-zinc-400 bg-zinc-900/50 border border-zinc-700 rounded-lg p-3">
                <p className="font-medium text-zinc-300 mb-2">Instructions:</p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>Click the login URL to open Zerodha</li>
                  <li>Login with your Zerodha credentials</li>
                  <li>Authorize the app when prompted</li>
                  <li>Copy the full URL from your browser after redirect</li>
                  <li>Paste it below</li>
                </ol>
              </div>

              <div className="space-y-2">
                <Label className="text-zinc-300">Redirect URL</Label>
                <Input
                  value={redirectUrl}
                  onChange={(e) => setRedirectUrl(e.target.value)}
                  placeholder="https://127.0.0.1/?request_token=xxxxx&..."
                  className="bg-zinc-900 border-zinc-700 text-zinc-200 font-mono text-sm"
                />
              </div>

              {stepErrors[3] && (
                <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-3">
                  {stepErrors[3]}
                </div>
              )}

              {requestToken && (
                <div className="space-y-2">
                  <Label className="text-zinc-300">Extracted Request Token</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      value={requestToken}
                      readOnly
                      className="bg-zinc-900 border-zinc-700 text-green-400 font-mono text-sm"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => copyToClipboard(requestToken, 'Request token')}
                      className="shrink-0 border-zinc-700 hover:bg-zinc-700"
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                  <Button
                    onClick={() => setCurrentStep(4)}
                    className="mt-2 bg-indigo-500 hover:bg-indigo-600 text-white"
                  >
                    Continue to Exchange
                  </Button>
                </div>
              )}
            </div>
          )}
        </StepCard>

        {/* Step 4: Exchange Token */}
        <StepCard
          stepNumber={4}
          title="Exchange Token"
          description="Exchange the request token for a new access token"
          status={getStepStatus(4)}
        >
          {currentStep >= 4 && (
            <div className="space-y-4">
              {stepErrors[4] && (
                <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-3 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <p>{stepErrors[4]}</p>
                    <Button
                      variant="link"
                      size="sm"
                      onClick={resetWizard}
                      className="text-red-400 hover:text-red-300 p-0 h-auto mt-1"
                    >
                      Start over with new login URL
                    </Button>
                  </div>
                </div>
              )}

              {!tokenData ? (
                <Button
                  onClick={handleExchangeToken}
                  disabled={exchangingToken || !requestToken}
                  className="bg-indigo-500 hover:bg-indigo-600 text-white"
                >
                  {exchangingToken ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Exchanging...
                    </>
                  ) : (
                    'Exchange Token'
                  )}
                </Button>
              ) : (
                <div className="space-y-3">
                  <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-4">
                    <div className="flex items-center gap-2 text-green-400 mb-3">
                      <CheckCircle2 className="w-5 h-5" />
                      <span className="font-medium">Token Obtained Successfully</span>
                    </div>
                    <div className="space-y-2 text-sm">
                      <div className="flex gap-2">
                        <span className="text-zinc-400">User:</span>
                        <span className="text-zinc-200">{tokenData.user_name}</span>
                      </div>
                      <div className="flex gap-2">
                        <span className="text-zinc-400">User ID:</span>
                        <span className="text-zinc-200">{tokenData.user_id}</span>
                      </div>
                      <div className="flex gap-2">
                        <span className="text-zinc-400">Token:</span>
                        <span className="text-zinc-200 font-mono">{maskToken(tokenData.access_token)}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => copyToClipboard(tokenData.access_token, 'Access token')}
                          className="h-5 px-1 text-zinc-400 hover:text-zinc-200"
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </StepCard>

        {/* Step 5: Deploy to Railway */}
        <StepCard
          stepNumber={5}
          title="Deploy to Railway"
          description="Update the environment variable and restart the service"
          status={getStepStatus(5)}
          isLast
        >
          {currentStep >= 5 && (
            <div className="space-y-4">
              {stepErrors[5] && (
                <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-3">
                  <p>{stepErrors[5]}</p>
                  <p className="text-zinc-400 mt-2">
                    You can manually copy the token and update Railway environment variables.
                  </p>
                </div>
              )}

              {deployed ? (
                <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-4">
                  <div className="flex items-center gap-2 text-green-400 mb-2">
                    <CheckCircle2 className="w-5 h-5" />
                    <span className="font-medium">Deployment Initiated Successfully</span>
                  </div>
                  <p className="text-sm text-zinc-400">
                    Railway is now redeploying the service with the new token.
                    This may take a minute. The connection status above will update once complete.
                  </p>
                </div>
              ) : (
                <>
                  <div className="text-sm text-zinc-400 bg-zinc-900/50 border border-zinc-700 rounded-lg p-3">
                    <p>
                      This will update <code className="bg-zinc-800 px-1 rounded">ZERODHA_ACCESS_TOKEN</code> in
                      Railway and trigger a redeployment. The service will restart automatically.
                    </p>
                  </div>

                  <div className="flex gap-3">
                    <Button
                      onClick={handleDeploy}
                      disabled={deploying || !tokenData}
                      className="bg-indigo-500 hover:bg-indigo-600 text-white"
                    >
                      {deploying ? (
                        <>
                          <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                          Deploying...
                        </>
                      ) : (
                        <>
                          <Rocket className="w-4 h-4 mr-2" />
                          Deploy to Railway
                        </>
                      )}
                    </Button>

                    {tokenData && (
                      <Button
                        variant="outline"
                        onClick={() => copyToClipboard(tokenData.access_token, 'Access token')}
                        className="border-zinc-700 hover:bg-zinc-700"
                      >
                        <Copy className="w-4 h-4 mr-2" />
                        Copy Token (Manual)
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </StepCard>
      </div>

      {/* Reset Button */}
      {currentStep > 1 && (
        <div className="pt-4 border-t border-zinc-700">
          <Button
            variant="ghost"
            onClick={resetWizard}
            className="text-zinc-400 hover:text-zinc-200"
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            Start Over
          </Button>
        </div>
      )}
    </div>
  )
}
