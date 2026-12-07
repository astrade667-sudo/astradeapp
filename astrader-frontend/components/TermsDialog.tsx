'use client';

import { useEffect, useState, useRef } from 'react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { acceptTC } from '@/lib/api/user';
import { toast } from 'sonner';
import { CheckCircle2, ScrollText, Shield } from 'lucide-react';

interface TermsDialogProps {
  isOpen: boolean;
  onAccept: () => void;
}

export default function TermsDialog({ isOpen, onAccept }: TermsDialogProps) {
  const [termsContent, setTermsContent] = useState<string>('');
  const [privacyContent, setPrivacyContent] = useState<string>('');
  const [hasScrolledTerms, setHasScrolledTerms] = useState(false);
  const [hasScrolledPrivacy, setHasScrolledPrivacy] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);
  const [activeTab, setActiveTab] = useState('terms');

  const termsRef = useRef<HTMLDivElement>(null);
  const privacyRef = useRef<HTMLDivElement>(null);

  // Load markdown content
  useEffect(() => {
    const loadContent = async () => {
      try {
        const [termsRes, privacyRes] = await Promise.all([
          fetch('/terms-and-conditions.md'),
          fetch('/privacy-policy.md'),
        ]);

        const termsText = await termsRes.text();
        const privacyText = await privacyRes.text();

        setTermsContent(termsText);
        setPrivacyContent(privacyText);
      } catch (error) {
        console.error('Failed to load T&C content:', error);
        toast.error('Failed to load Terms & Conditions');
      }
    };

    if (isOpen) {
      loadContent();
    }
  }, [isOpen]);

  // Handle scroll detection
  const handleScroll = (e: React.UIEvent<HTMLDivElement>, type: 'terms' | 'privacy') => {
    const element = e.currentTarget;
    const scrolledToBottom =
      Math.abs(element.scrollHeight - element.scrollTop - element.clientHeight) < 10;

    if (scrolledToBottom) {
      if (type === 'terms') {
        setHasScrolledTerms(true);
      } else {
        setHasScrolledPrivacy(true);
      }
    }
  };

  const canAccept = hasScrolledTerms && hasScrolledPrivacy;

  const handleAccept = async () => {
    setIsAccepting(true);
    try {
      const response = await acceptTC();

      if (response.success) {
        toast.success('Terms & Conditions accepted successfully');
        onAccept();
      } else {
        toast.error(response.error || 'Failed to accept Terms & Conditions');
      }
    } catch (error) {
      console.error('Failed to accept T&C:', error);
      toast.error('An error occurred. Please try again.');
    } finally {
      setIsAccepting(false);
    }
  };

  return (
    <Dialog open={isOpen} modal>
      <DialogContent
        className="max-w-4xl h-[80vh] p-0 gap-0 bg-gray-900 border-gray-700 flex flex-col"
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        {/* Header */}
        <div className="flex-shrink-0 bg-gray-900 border-b border-gray-700 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-yellow-500/10 rounded-lg">
              <ScrollText className="w-6 h-6 text-yellow-500" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-gray-100">Welcome to ASTrade</h2>
              <p className="text-sm text-gray-400">
                Please review and accept our terms to continue
              </p>
            </div>
          </div>
        </div>

        {/* Content */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col overflow-hidden">
          <div className="px-6 pt-4 border-b border-gray-800 flex-shrink-0">
            <TabsList className="grid w-full grid-cols-2 bg-gray-800">
              <TabsTrigger
                value="terms"
                className="data-[state=active]:bg-gray-700 data-[state=active]:text-yellow-500"
              >
                <ScrollText className="w-4 h-4 mr-2" />
                Terms & Conditions
                {hasScrolledTerms && <CheckCircle2 className="w-4 h-4 ml-2 text-green-500" />}
              </TabsTrigger>
              <TabsTrigger
                value="privacy"
                className="data-[state=active]:bg-gray-700 data-[state=active]:text-yellow-500"
              >
                <Shield className="w-4 h-4 mr-2" />
                Privacy Policy
                {hasScrolledPrivacy && <CheckCircle2 className="w-4 h-4 ml-2 text-green-500" />}
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="terms" className="flex-1 m-0 p-0 min-h-0 overflow-hidden">
            <div
              ref={termsRef}
              onScroll={(e) => handleScroll(e, 'terms')}
              className="h-full overflow-y-auto px-6 py-4"
            >
              <div className="text-gray-300 text-sm leading-relaxed space-y-4">
                {termsContent.split('\n').map((line, index) => {
                  // H1 heading
                  if (line.startsWith('# ') && !line.startsWith('## ')) {
                    return <h1 key={index} className="text-2xl font-bold text-gray-100 mt-6 mb-3">{line.replace('# ', '')}</h1>;
                  }
                  // H2 heading
                  if (line.startsWith('## ')) {
                    return <h2 key={index} className="text-xl font-semibold text-gray-100 mt-5 mb-2">{line.replace('## ', '')}</h2>;
                  }
                  // H3 heading
                  if (line.startsWith('### ')) {
                    return <h3 key={index} className="text-lg font-medium text-gray-200 mt-4 mb-2">{line.replace('### ', '')}</h3>;
                  }
                  // Bold text
                  if (line.includes('**')) {
                    const parts = line.split('**');
                    return (
                      <p key={index} className="mb-2">
                        {parts.map((part, i) => i % 2 === 1 ? <strong key={i} className="font-semibold text-gray-200">{part}</strong> : part)}
                      </p>
                    );
                  }
                  // List items
                  if (line.trim().startsWith('- ')) {
                    return <li key={index} className="ml-4 mb-1">{line.replace(/^- /, '')}</li>;
                  }
                  // Dividers
                  if (line.trim() === '---') {
                    return <hr key={index} className="my-6 border-gray-700" />;
                  }
                  // Empty lines
                  if (line.trim() === '') {
                    return <div key={index} className="h-2" />;
                  }
                  // Regular paragraphs
                  return <p key={index} className="mb-2">{line}</p>;
                })}
              </div>
              {!hasScrolledTerms && termsContent && (
                <div className="sticky bottom-0 left-0 right-0 py-4 bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent pointer-events-none">
                  <p className="text-center text-yellow-500 text-sm font-medium animate-pulse">
                    ↓ Please scroll to the bottom to continue ↓
                  </p>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="privacy" className="flex-1 m-0 p-0 min-h-0 overflow-hidden">
            <div
              ref={privacyRef}
              onScroll={(e) => handleScroll(e, 'privacy')}
              className="h-full overflow-y-auto px-6 py-4"
            >
              <div className="text-gray-300 text-sm leading-relaxed space-y-4">
                {privacyContent.split('\n').map((line, index) => {
                  // H1 heading
                  if (line.startsWith('# ') && !line.startsWith('## ')) {
                    return <h1 key={index} className="text-2xl font-bold text-gray-100 mt-6 mb-3">{line.replace('# ', '')}</h1>;
                  }
                  // H2 heading
                  if (line.startsWith('## ')) {
                    return <h2 key={index} className="text-xl font-semibold text-gray-100 mt-5 mb-2">{line.replace('## ', '')}</h2>;
                  }
                  // H3 heading
                  if (line.startsWith('### ')) {
                    return <h3 key={index} className="text-lg font-medium text-gray-200 mt-4 mb-2">{line.replace('### ', '')}</h3>;
                  }
                  // Bold text
                  if (line.includes('**')) {
                    const parts = line.split('**');
                    return (
                      <p key={index} className="mb-2">
                        {parts.map((part, i) => i % 2 === 1 ? <strong key={i} className="font-semibold text-gray-200">{part}</strong> : part)}
                      </p>
                    );
                  }
                  // List items
                  if (line.trim().startsWith('- ')) {
                    return <li key={index} className="ml-4 mb-1">{line.replace(/^- /, '')}</li>;
                  }
                  // Dividers
                  if (line.trim() === '---') {
                    return <hr key={index} className="my-6 border-gray-700" />;
                  }
                  // Empty lines
                  if (line.trim() === '') {
                    return <div key={index} className="h-2" />;
                  }
                  // Regular paragraphs
                  return <p key={index} className="mb-2">{line}</p>;
                })}
              </div>
              {!hasScrolledPrivacy && privacyContent && (
                <div className="sticky bottom-0 left-0 right-0 py-4 bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent pointer-events-none">
                  <p className="text-center text-yellow-500 text-sm font-medium animate-pulse">
                    ↓ Please scroll to the bottom to continue ↓
                  </p>
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>

        {/* Footer */}
        <div className="flex-shrink-0 bg-gray-900 border-t border-gray-700 px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4 text-sm">
              <div className="flex items-center gap-2">
                {hasScrolledTerms ? (
                  <CheckCircle2 className="w-5 h-5 text-green-500" />
                ) : (
                  <div className="w-5 h-5 rounded-full border-2 border-gray-600" />
                )}
                <span className={hasScrolledTerms ? 'text-green-500' : 'text-gray-500'}>
                  Terms & Conditions
                </span>
              </div>
              <div className="flex items-center gap-2">
                {hasScrolledPrivacy ? (
                  <CheckCircle2 className="w-5 h-5 text-green-500" />
                ) : (
                  <div className="w-5 h-5 rounded-full border-2 border-gray-600" />
                )}
                <span className={hasScrolledPrivacy ? 'text-green-500' : 'text-gray-500'}>
                  Privacy Policy
                </span>
              </div>
            </div>

            <Button
              onClick={handleAccept}
              disabled={!canAccept || isAccepting}
              className="bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-semibold px-8 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isAccepting ? (
                <>
                  <div className="w-4 h-4 border-2 border-gray-900 border-t-transparent rounded-full animate-spin mr-2" />
                  Accepting...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-5 h-5 mr-2" />
                  I Accept
                </>
              )}
            </Button>
          </div>

          {!canAccept && (
            <p className="text-xs text-gray-500 mt-2 text-right">
              Please read both documents completely to enable the Accept button
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
